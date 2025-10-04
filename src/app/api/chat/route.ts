/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unused-vars, @typescript-eslint/no-unsafe-call */
import { BigQuery } from "@google-cloud/bigquery";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { StringOutputParser } from "@langchain/core/output_parsers";
import { FewShotPromptTemplate, PromptTemplate } from "@langchain/core/prompts";
import { ChatGoogleGenerativeAI } from "@langchain/google-genai";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { Parser } from "node-sql-parser";
import { env } from "~/env";
import { ContextualResponseGenerator } from "~/lib/contextual-response";
import { conversationMemory } from "~/lib/conversation-memory";
import { auth } from "~/server/auth";
import { db } from "~/server/db";
import { chats, connections, messages, type Connection } from "~/server/db/schema";

// =================================================================================
// 0. PROGRESS STREAM FOR SSE
// =================================================================================

class ProgressStream {
    private encoder = new TextEncoder();
    private controller: ReadableStreamDefaultController | null = null;

    getStream(): ReadableStream {
        return new ReadableStream({
            start: (controller) => {
                this.controller = controller;
            },
        });
    }

    sendProgress(stage: string, message: string, progress: number) {
        if (this.controller) {
            const data = JSON.stringify({ type: 'progress', stage, message, progress });
            this.controller.enqueue(this.encoder.encode(`data: ${data}\n\n`));
        }
    }

    sendResult(data: any) {
        if (this.controller) {
            const result = JSON.stringify({ type: 'result', data });
            this.controller.enqueue(this.encoder.encode(`data: ${result}\n\n`));
            this.controller.close();
        }
    }

    sendError(error: string) {
        if (this.controller) {
            const errorData = JSON.stringify({ type: 'error', error });
            this.controller.enqueue(this.encoder.encode(`data: ${errorData}\n\n`));
            this.controller.close();
        }
    }
}

// =================================================================================
// 1. TYPE DEFINITIONS & CONFIGURATION
// =================================================================================

interface TableSchema {
    tableName: string;
    columns: Array<{
        columnName: string;
        dataType: string;
        isNullable: string;
        description?: string;
    }>;
}

type TextBlock = { type: 'text'; content: string };
type KpiBlock = { type: 'kpi'; content: { title: string; value: number | string; change?: string; changeType?: 'positive' | 'negative' | 'neutral' } };
type TableBlock = { type: 'table'; content: { title?: string; headers: string[]; rows: (string | number)[][] } };
type ChartBlock = { type: 'chart'; content: { title?: string; chartType: 'bar' | 'line' | 'pie' | 'doughnut'; data: any } };
export type InsightBlock = TextBlock | KpiBlock | TableBlock | ChartBlock;

class PipelineError extends Error {
    constructor(public message: string, public code: string, public recoverable = false) { super(message); this.name = 'PipelineError'; }
}
class ValidationError extends PipelineError { constructor(message: string) { super(message, 'VALIDATION_FAILED', false); } }
class LLMError extends PipelineError { constructor(message: string) { super(message, 'LLM_GENERATION_FAILED', true); } }
class SQLValidationError extends PipelineError { constructor(message: string) { super(message, 'SQL_VALIDATION_FAILED', false); } }

// =================================================================================
// SQL VALIDATION SYSTEM
// =================================================================================

interface SQLValidationResult {
    isValid: boolean;
    errors: string[];
    sanitized: string;
    warnings: string[];
}

class SQLValidator {
    private parser = new Parser();
    private readonly MAX_QUERY_LIMIT = 100000;
    private readonly DEFAULT_QUERY_LIMIT = 10000;

    async validateSQL(
        sql: string,
        allowedTables: string[],
        projectId: string,
        schemaName: string
    ): Promise<SQLValidationResult> {
        const errors: string[] = [];
        const warnings: string[] = [];

        try {
            // Step 1: Basic syntax validation
            const syntaxCheck = this.validateSyntax(sql);
            if (!syntaxCheck.isValid) {
                return { isValid: false, errors: syntaxCheck.errors, sanitized: '', warnings };
            }

            // Step 2: Parse SQL to AST
            let ast: any;
            try {
                ast = this.parser.astify(sql, { database: 'BigQuery' });
            } catch (parseError) {
                // If standard parsing fails, try with more lenient options
                console.warn("Standard SQL parsing failed, attempting recovery:", parseError);
                return {
                    isValid: false,
                    errors: [`SQL parsing error: ${(parseError as Error).message}`],
                    sanitized: '',
                    warnings
                };
            }

            // Step 3: Validate table access
            const usedTables = this.extractTables(ast);
            const fullyQualifiedAllowed = allowedTables.map(table =>
                `${projectId}.${schemaName}.${table}`
            );

            const unauthorizedTables = usedTables.filter(table => {
                const normalized = table.replace(/`/g, '').toLowerCase();
                return !fullyQualifiedAllowed.some(allowed =>
                    normalized === allowed.toLowerCase() ||
                    normalized.endsWith(`.${table.split('.').pop()?.toLowerCase()}`)
                );
            });

            if (unauthorizedTables.length > 0) {
                errors.push(`Unauthorized tables detected: ${unauthorizedTables.join(', ')}`);
                return { isValid: false, errors, sanitized: '', warnings };
            }

            // Step 4: Check for dangerous operations
            const dangerCheck = this.containsDangerousOperations(ast);
            if (dangerCheck.isDangerous) {
                errors.push(...dangerCheck.reasons);
                return { isValid: false, errors, sanitized: '', warnings };
            }

            // Step 5: Validate query complexity
            const complexityCheck = this.validateComplexity(ast);
            if (!complexityCheck.isValid) {
                errors.push(...complexityCheck.errors);
            }
            warnings.push(...complexityCheck.warnings);

            // Step 6: Apply safety limits and sanitization
            const sanitized = this.addSafetyLimits(sql);

            // Step 7: Validate result set size
            if (!this.hasReasonableLimit(sanitized)) {
                warnings.push(`Query may return large result sets. Consider adding filters or limiting results.`);
            }

            return {
                isValid: errors.length === 0,
                errors,
                sanitized: errors.length === 0 ? sanitized : '',
                warnings
            };

        } catch (error) {
            console.error("Unexpected validation error:", error);
            return {
                isValid: false,
                errors: [`Validation error: ${(error as Error).message}`],
                sanitized: '',
                warnings
            };
        }
    }

    private validateSyntax(sql: string): { isValid: boolean; errors: string[] } {
        const errors: string[] = [];

        // Check for empty or whitespace-only queries
        if (!sql || sql.trim().length === 0) {
            errors.push("Query cannot be empty");
            return { isValid: false, errors };
        }

        // Check for balanced parentheses
        const openParens = (sql.match(/\(/g) ?? []).length;
        const closeParens = (sql.match(/\)/g) ?? []).length;
        if (openParens !== closeParens) {
            errors.push("Unbalanced parentheses in query");
        }

        // Check for balanced backticks
        const backticks = (sql.match(/`/g) ?? []).length;
        if (backticks % 2 !== 0) {
            errors.push("Unbalanced backticks in query");
        }

        // Check for SQL injection patterns
        const injectionPatterns = [
            /;\s*DROP/i,
            /;\s*DELETE/i,
            /;\s*TRUNCATE/i,
            /UNION\s+SELECT.*FROM\s+INFORMATION_SCHEMA/i,
            /--\s*$/m,  // SQL comments at end of line
            /\/\*.*\*\//s  // Block comments
        ];

        for (const pattern of injectionPatterns) {
            if (pattern.test(sql)) {
                errors.push("Query contains potentially malicious patterns");
                break;
            }
        }

        return { isValid: errors.length === 0, errors };
    }

    private extractTables(ast: any): string[] {
        const tables: string[] = [];

        const extractFromNode = (node: any) => {
            if (!node) return;

            if (node.table) {
                const tableName = typeof node.table === 'string'
                    ? node.table
                    : node.table.table ?? node.table.name;
                if (tableName) tables.push(tableName);
            }

            if (node.from) {
                if (Array.isArray(node.from)) {
                    node.from.forEach(extractFromNode);
                } else {
                    extractFromNode(node.from);
                }
            }

            if (node.join) {
                if (Array.isArray(node.join)) {
                    node.join.forEach(extractFromNode);
                } else {
                    extractFromNode(node.join);
                }
            }

            if (node.with) {
                if (Array.isArray(node.with)) {
                    node.with.forEach((cte: any) => extractFromNode(cte.stmt));
                }
            }
        };

        if (Array.isArray(ast)) {
            ast.forEach(extractFromNode);
        } else {
            extractFromNode(ast);
        }

        return [...new Set(tables)];
    }

    private containsDangerousOperations(ast: any): { isDangerous: boolean; reasons: string[] } {
        const reasons: string[] = [];

        // Check for DDL/DML operations
        const dangerousTypes = ['CREATE', 'DROP', 'ALTER', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'GRANT', 'REVOKE'];

        const checkNode = (node: any) => {
            if (!node) return;

            const nodeType = node.type?.toUpperCase();
            if (nodeType && dangerousTypes.includes(nodeType)) {
                reasons.push(`Dangerous operation detected: ${nodeType}`);
            }

            // Check for nested queries
            if (node.with) {
                if (Array.isArray(node.with)) {
                    node.with.forEach((cte: any) => checkNode(cte.stmt));
                }
            }

            // Check for UDFs or EXECUTE statements
            if (node.expr?.type === 'function') {
                const funcName = node.expr.name?.toUpperCase();
                const dangerousFunctions = ['EXECUTE', 'EXEC', 'CALL'];
                if (funcName && dangerousFunctions.includes(funcName)) {
                    reasons.push(`Dangerous function detected: ${funcName}`);
                }
            }
        };

        if (Array.isArray(ast)) {
            ast.forEach(checkNode);
        } else {
            checkNode(ast);
        }

        return { isDangerous: reasons.length > 0, reasons };
    }

    private validateComplexity(ast: any): { isValid: boolean; errors: string[]; warnings: string[] } {
        const errors: string[] = [];
        const warnings: string[] = [];
        let joinCount = 0;
        let subqueryCount = 0;

        const analyzeNode = (node: any, depth = 0) => {
            if (!node) return;

            if (depth > 5) {
                warnings.push("Query has deep nesting (>5 levels), which may impact performance");
            }

            if (node.join) {
                joinCount += Array.isArray(node.join) ? node.join.length : 1;
            }

            if (node.from) {
                const fromList = Array.isArray(node.from) ? node.from : [node.from];
                fromList.forEach((item: any) => {
                    if (item.expr?.ast) {
                        subqueryCount++;
                        analyzeNode(item.expr.ast, depth + 1);
                    }
                });
            }

            if (node.with) {
                const withList = Array.isArray(node.with) ? node.with : [node.with];
                withList.forEach((cte: any) => analyzeNode(cte.stmt, depth + 1));
            }
        };

        if (Array.isArray(ast)) {
            ast.forEach(node => analyzeNode(node));
        } else {
            analyzeNode(ast);
        }

        if (joinCount > 10) {
            warnings.push(`Query contains ${joinCount} joins, which may impact performance`);
        }

        if (subqueryCount > 5) {
            warnings.push(`Query contains ${subqueryCount} subqueries, consider optimizing with CTEs`);
        }

        return { isValid: true, errors, warnings };
    }

    private addSafetyLimits(sql: string): string {
        const trimmedSql = sql.trim();

        // Check if LIMIT already exists
        const limitMatch = /\bLIMIT\s+(\d+)\b/i.exec(trimmedSql);

        if (limitMatch) {
            const existingLimit = parseInt(limitMatch[1]!, 10);

            // If limit is too high, replace it
            if (existingLimit > this.MAX_QUERY_LIMIT) {
                return trimmedSql.replace(
                    /\bLIMIT\s+\d+\b/i,
                    `LIMIT ${this.MAX_QUERY_LIMIT}`
                );
            }

            return trimmedSql;
        }

        // Add default limit if none exists
        return `${trimmedSql}\nLIMIT ${this.DEFAULT_QUERY_LIMIT}`;
    }

    private hasReasonableLimit(sql: string): boolean {
        const limitMatch = /\bLIMIT\s+(\d+)\b/i.exec(sql);
        if (!limitMatch) return false;

        const limit = parseInt(limitMatch[1]!, 10);
        return limit <= this.DEFAULT_QUERY_LIMIT;
    }
}

// Global validator instance
const sqlValidator = new SQLValidator();

// =================================================================================
// LANGCHAIN-BASED SQL GENERATION SYSTEM
// =================================================================================

interface SQLExample {
    input: string;
    output: string;
    context?: string;
}

class ReliableSQLGenerator {
    private primaryModel: ChatGoogleGenerativeAI;
    private fallbackModel: ChatGoogleGenerativeAI;
    private fastModel: ChatGoogleGenerativeAI;
    private examples: SQLExample[];
    private outputParser: StringOutputParser;
    private rateLimitTracker: { requests: number; resetTime: number } = { requests: 0, resetTime: Date.now() + 60000 };
    private readonly MAX_REQUESTS_PER_MINUTE = 15; // Conservative limit

    constructor() {
        // Primary model: Gemini 2.5 Pro for complex queries
        this.primaryModel = new ChatGoogleGenerativeAI({
            model: "gemini-2.5-pro",
            apiKey: env.GOOGLE_GENERATIVE_AI_API_KEY,
            maxRetries: 2, // Reduced retries to avoid rate limits
            temperature: 0.1,
            maxOutputTokens: 6144, // Reduced token limit
        });

        // Fallback model: Gemini Flash for speed when primary fails
        this.fallbackModel = new ChatGoogleGenerativeAI({
            model: "gemini-flash-latest",
            apiKey: env.GOOGLE_GENERATIVE_AI_API_KEY,
            maxRetries: 1, // Minimal retries for fallback
            temperature: 0.1,
            maxOutputTokens: 4096, // Reduced token limit
        });

        // Fast model: For simple queries and source selection
        this.fastModel = new ChatGoogleGenerativeAI({
            model: "gemini-flash-latest",
            apiKey: env.GOOGLE_GENERATIVE_AI_API_KEY,
            maxRetries: 2,
            temperature: 0.2,
            maxOutputTokens: 2048,
        });

        this.outputParser = new StringOutputParser();
        this.examples = this.loadSQLExamples();
    }

    private checkRateLimit(): boolean {
        const now = Date.now();

        // Reset counter if minute has passed
        if (now > this.rateLimitTracker.resetTime) {
            this.rateLimitTracker.requests = 0;
            this.rateLimitTracker.resetTime = now + 60000;
        }

        return this.rateLimitTracker.requests < this.MAX_REQUESTS_PER_MINUTE;
    }

    private incrementRateLimit(): void {
        this.rateLimitTracker.requests++;
    }

    private async waitForRateLimit(): Promise<void> {
        const waitTime = Math.max(0, this.rateLimitTracker.resetTime - Date.now());
        if (waitTime > 0) {
            console.log(`[RateLimit] Waiting ${Math.ceil(waitTime / 1000)}s before next request...`);
            await new Promise(resolve => setTimeout(resolve, waitTime + 1000)); // Extra 1s buffer
        }
    }

    private loadSQLExamples(): SQLExample[] {
        // Few-shot examples for better SQL generation
        // NOTE: These use placeholder names - the model MUST replace with actual schema table names
        return [
            {
                input: "Show me website traffic stats",
                output: `SELECT 
    SUM(sessions) as total_sessions,
    SUM(page_views) as total_page_views,
    AVG(session_duration) as avg_duration
FROM \`project_id.schema_name.actual_table_name\`
WHERE DATE(date) >= DATE_SUB(CURRENT_DATE(), INTERVAL 30 DAY)`,
                context: "Analytics data - use actual table from schema"
            },
            {
                input: "Top performing content",
                output: `SELECT 
    page_title,
    SUM(views) as total_views,
    SUM(unique_visitors) as unique_visitors
FROM \`project_id.schema_name.actual_table_name\`
WHERE DATE(date) >= DATE_SUB(CURRENT_DATE(), INTERVAL 7 DAY)
GROUP BY page_title
ORDER BY total_views DESC
LIMIT 10`,
                context: "Content analytics - use actual schema tables"
            },
            {
                input: "User engagement trends",
                output: `SELECT 
    DATE(timestamp) as day,
    COUNT(DISTINCT user_id) as daily_active_users,
    COUNT(*) as total_events
FROM \`project_id.schema_name.actual_events_table\`
WHERE DATE(timestamp) >= DATE_SUB(CURRENT_DATE(), INTERVAL 14 DAY)
GROUP BY day
ORDER BY day DESC`,
                context: "Event tracking - replace with real table names"
            },
            {
                input: "Company performance overview",
                output: `SELECT 
    COUNT(*) as total_records,
    COUNT(DISTINCT user_id) as unique_users,
    MAX(DATE(created_at)) as latest_data
FROM \`project_id.schema_name.main_table\`
WHERE DATE(created_at) >= DATE_SUB(CURRENT_DATE(), INTERVAL 30 DAY)`,
                context: "General stats - use actual schema tables"
            },
        ];
    }

    async selectSourcesWithAI(question: string, connections: Connection[]): Promise<string[]> {
        // Simple heuristic-based selection to avoid API calls when possible
        const questionLower = question.toLowerCase();

        // Keywords that suggest all sources should be used
        const allSourcesKeywords = ['company', 'overall', 'total', 'all', 'entire', 'complete', 'comprehensive'];
        if (allSourcesKeywords.some(keyword => questionLower.includes(keyword))) {
            console.log("[Heuristic] Using all sources based on keywords");
            return connections.map(c => c.schemaName);
        }

        // Service-specific keywords
        const serviceKeywords = {
            'google': ['google', 'analytics', 'ga4', 'search', 'ads'],
            'linkedin': ['linkedin', 'professional', 'network'],
            'posthog': ['posthog', 'events', 'tracking', 'behavior']
        };

        for (const [service, keywords] of Object.entries(serviceKeywords)) {
            if (keywords.some(keyword => questionLower.includes(keyword))) {
                const matchingConnections = connections.filter(c =>
                    c.serviceName.toLowerCase().includes(service)
                );
                if (matchingConnections.length > 0) {
                    console.log(`[Heuristic] Using ${service} sources based on keywords`);
                    return matchingConnections.map(c => c.schemaName);
                }
            }
        }

        // If no heuristic match and rate limit allows, use AI
        if (!this.checkRateLimit()) {
            console.log("[RateLimit] Skipping AI source selection, using all sources");
            return connections.map(c => c.schemaName);
        }

        const sourceDescriptions = connections.map(conn =>
            JSON.stringify({
                serviceName: conn.serviceName,
                schemaName: conn.schemaName,
            })
        ).join('\n');

        const prompt = PromptTemplate.fromTemplate(`Select relevant data sources. Return JSON array of schemaName values.

QUESTION: "{question}"

SOURCES:\n{sources}

JSON:`);

        try {
            this.incrementRateLimit();
            const chain = prompt.pipe(this.fastModel).pipe(this.outputParser);
            const result = await chain.invoke({
                question,
                sources: sourceDescriptions,
            });

            const schemas = this.parseSchemaSelection(result);
            const validSchemas = schemas.filter(schema =>
                connections.some(c => c.schemaName === schema)
            );

            console.log("[LangChain] Source selection", {
                question: question.slice(0, 80),
                selected: validSchemas,
            });

            return validSchemas;
        } catch (error) {
            console.error("[LangChain] Source selection failed:", error);
            // Fallback: return all connections
            return connections.map(c => c.schemaName);
        }
    }

    async generateSQL(
        question: string,
        schemas: TableSchema[],
        projectId: string,
        schemaName: string,
        useComplexModel = true // Default to the more powerful model
    ): Promise<string> {
        console.log(`[LangChain] Generating SQL for question: "${question}" with schema: ${schemaName}`);
        console.log(`[LangChain] Available tables:`, schemas.map(s => s.tableName));

        // Check rate limits
        if (!this.checkRateLimit()) {
            console.warn(`[RateLimit] Rate limit reached, waiting...`);
            await this.waitForRateLimit();
        }

        // Use fast model by default to reduce rate limits, only use complex for difficult queries
        const model = useComplexModel && schemas.length > 5 ? this.primaryModel : this.fallbackModel;
        const modelName = useComplexModel && schemas.length > 5 ? 'gemini-2.5-pro' : 'gemini-flash-latest';
        console.log(`[LangChain] Using model: ${modelName}`);

        const schemaString = schemas
            .map(s => `**Table: \`${projectId}.${schemaName}.${s.tableName}\`**\nColumns: ${s.columns.map(c => `\`${c.columnName}\` (${c.dataType})`).join(', ')}`)
            .join('\n\n');

        try {
            this.incrementRateLimit();

            // First attempt with the full few-shot prompt
            const result = await this.runSQLGenerationChain(model, question, schemaString, projectId, schemaName);
            console.log(`[LangChain] SQL generated successfully on first attempt with ${modelName}`);

            const sql = this.extractSQL(result);

            return sql;
        } catch (error) {
            console.warn(`[LangChain] Initial SQL generation failed. Error:`, error);

            // Check if it's a rate limit error
            if (error instanceof Error && (error.message.includes('429') || error.message.includes('rate limit'))) {
                console.warn(`[RateLimit] Detected rate limit error, waiting before retry...`);
                await this.waitForRateLimit();
            }

            // Retry attempt with a simpler, more direct prompt
            try {
                const simplifiedPrompt = `You are a Google BigQuery expert. Your ONLY task is to generate a single, valid SQL query.

**CRITICAL RULES:**
1.  **Strictly Adhere to Schema:** You MUST ONLY use the tables and columns listed in the "AVAILABLE TABLES" section below. Do not invent or assume any table or column names. If you cannot answer the question with the given tables, generate a query that selects the text 'Unable to answer question with available tables'.
2.  **Fully Qualify Table Names:** ALL table names MUST be fully qualified: \`${projectId}.${schemaName}.table_name\`
3.  **Use Backticks:** Use backticks around all table and column references.

**AVAILABLE TABLES:**
{schema}

**USER QUESTION:**
{input}

**SQL QUERY:`;

                const promptTemplate = PromptTemplate.fromTemplate(simplifiedPrompt);
                const chain = promptTemplate.pipe(model).pipe(this.outputParser);

                const result = await chain.invoke({
                    input: question,
                    schema: schemaString,
                    projectId,
                    schemaName,
                });

                const cleanSQL = this.extractSQL(result);
                console.log(`[LangChain] SQL generated successfully on retry with simplified prompt.`);
                return cleanSQL;

            } catch (retryError) {
                console.error(`[LangChain] SQL generation failed on both attempts:`, retryError);
                throw new LLMError(`SQL generation failed: ${(retryError as Error).message}`);
            }
        }
    }

    private async runSQLGenerationChain(
        model: ChatGoogleGenerativeAI,
        question: string,
        schemaString: string,
        projectId: string,
        schemaName: string
    ): Promise<string> {
        const examplePrompt = new PromptTemplate({
            template: "User question: {input}\nSQL query: {output}",
            inputVariables: ["input", "output"],
        });

        const fewShotPrompt = new FewShotPromptTemplate({
            examples: this.examples.slice(0, 3).map(ex => ({
                input: ex.input,
                output: ex.output,
            })),
            examplePrompt,
            prefix: `You are a Google BigQuery expert. Your ONLY task is to generate a single, valid SQL query using EXCLUSIVELY the tables and columns provided below.

**CRITICAL RULES - VIOLATION WILL CAUSE FAILURE:**
1.  **SCHEMA ENFORCEMENT:** You MUST ONLY use tables and columns from the "AVAILABLE TABLES" section below. Any reference to tables not listed will cause validation failure.
2.  **NO INVENTED NAMES:** Do NOT create, assume, or invent any table names like "ProjectMetrics", "EventMetrics", "SessionMetrics", etc. These will cause errors.
3.  **FULLY QUALIFIED NAMES:** ALL table references MUST be: \`${projectId}.${schemaName}.actual_table_name\`
4.  **EXACT COLUMN NAMES:** Use only the exact column names provided in the schema.
5.  **BACKTICKS REQUIRED:** Use backticks around all table and column references.
6.  **PREFER AGGREGATIONS:** Use SUM, COUNT, AVG for meaningful insights.
7.  **DATE FILTERING:** Add appropriate date filters for time-series data.

Note: The examples below use placeholder names. You MUST replace them with actual table/column names from the provided schema.

**EXAMPLES:**`,
            suffix: `

**AVAILABLE TABLES:**
{schema}

**USER QUESTION:**
{input}

**SQL QUERY:`,
            inputVariables: ["input", "schema", "projectId", "schemaName"],
            exampleSeparator: "\n\n",
        });

        const chain = fewShotPrompt.pipe(model).pipe(this.outputParser);
        return await chain.invoke({
            input: question,
            schema: schemaString,
            projectId,
            schemaName,
        });
    }

    private extractSQL(rawOutput: string): string {
        // Remove markdown code blocks
        let sql = rawOutput.trim();

        // Remove ```sql and ``` markers
        sql = sql.replace(/^```sql\s*/i, '').replace(/\s*```$/, '');

        // Remove any leading/trailing whitespace
        sql = sql.trim();

        // Remove any explanatory text before or after the query
        // Keep only the SQL query part (SELECT, WITH, etc.)
        const sqlPattern = /(WITH\s+[\s\S]+|SELECT\s+[\s\S]+)/i;
        const sqlMatch = sqlPattern.exec(sql);
        if (sqlMatch?.[0]) {
            sql = sqlMatch[0].trim();
        }

        return sql;
    }

    private parseSchemaSelection(rawResponse: string): string[] {
        const cleaned = rawResponse.trim();
        const fenceMatch = /```(?:json)?\s*([\s\S]*?)\s*```/i.exec(cleaned);
        const candidate = fenceMatch ? fenceMatch[1]?.trim() ?? "" : cleaned;
        const jsonSlice = this.extractJsonArray(candidate);

        if (!jsonSlice) {
            throw new SyntaxError("Model response did not contain a valid JSON array.");
        }

        const parsed = JSON.parse(jsonSlice);
        if (!Array.isArray(parsed)) {
            throw new SyntaxError("Model response JSON is not an array.");
        }

        const strings = parsed
            .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
            .map(item => item.trim());

        return Array.from(new Set(strings));
    }

    private extractJsonArray(text: string): string | null {
        const trimmed = text.trim();

        // Try direct parsing
        try {
            const parsed = JSON.parse(trimmed);
            return Array.isArray(parsed) ? trimmed : null;
        } catch {
            // Continue to extraction
        }

        // Extract array from text
        const firstBracket = trimmed.indexOf('[');
        const lastBracket = trimmed.lastIndexOf(']');

        if (firstBracket !== -1 && lastBracket !== -1 && lastBracket > firstBracket) {
            const slice = trimmed.slice(firstBracket, lastBracket + 1);
            try {
                const parsed = JSON.parse(slice);
                return Array.isArray(parsed) ? slice : null;
            } catch {
                return null;
            }
        }

        return null;
    }
}

// Global SQL generator instance with rate limiting
const sqlGenerator = new ReliableSQLGenerator();

// Global request queue to manage API calls
class RequestQueue {
    private queue: Array<() => Promise<any>> = [];
    private processing = false;
    private readonly DELAY_BETWEEN_REQUESTS = 2000; // 2 seconds between requests

    async add<T>(request: () => Promise<T>): Promise<T> {
        return new Promise((resolve, reject) => {
            this.queue.push(async () => {
                try {
                    const result = await request();
                    resolve(result);
                } catch (error) {
                    reject(error instanceof Error ? error : new Error(String(error)));
                }
            });
            void this.process();
        });
    }

    private async process() {
        if (this.processing || this.queue.length === 0) return;

        this.processing = true;

        while (this.queue.length > 0) {
            const request = this.queue.shift()!;
            try {
                await request();
            } catch (error) {
                console.error('[RequestQueue] Request failed:', error);
            }

            // Wait between requests to avoid rate limits
            if (this.queue.length > 0) {
                await new Promise(resolve => setTimeout(resolve, this.DELAY_BETWEEN_REQUESTS));
            }
        }

        this.processing = false;
    }
}

const requestQueue = new RequestQueue();

// =================================================================================
// QUERY RESULT VALIDATION SYSTEM
// =================================================================================

interface HistoricalStats {
    avgRowCount: number;
    typicalRanges: Map<string, [number, number]>;
    lastUpdated: number;
}

interface ResultValidationResult {
    isValid: boolean;
    warnings: string[];
    severity: 'low' | 'medium' | 'high';
    recommendations: string[];
}

class QueryResultValidator {
    private readonly MAX_SAFE_RESULTS = 100000;
    private readonly MIN_EXPECTED_RESULTS = 0;
    private readonly ANOMALY_MULTIPLIER = 10;
    private readonly RANGE_DEVIATION_THRESHOLD = 2;

    validateResults(
        results: Record<string, unknown>[],
        context: {
            question: string;
            schemaName: string;
            historicalStats?: HistoricalStats;
        }
    ): ResultValidationResult {
        const warnings: string[] = [];
        const recommendations: string[] = [];
        let severity: 'low' | 'medium' | 'high' = 'low';

        // 1. Basic Size Validation
        const sizeValidation = this.validateResultSize(results);
        warnings.push(...sizeValidation.warnings);
        if (sizeValidation.severity === 'high') {
            severity = 'high';
        }

        // 2. Data Quality Checks
        const qualityValidation = this.validateDataQuality(results);
        warnings.push(...qualityValidation.warnings);
        recommendations.push(...qualityValidation.recommendations);

        // 3. Schema Consistency
        const schemaValidation = this.validateSchemaConsistency(results);
        warnings.push(...schemaValidation.warnings);

        // 4. Historical Comparison (if available)
        if (context.historicalStats) {
            const historicalValidation = this.validateAgainstHistory(
                results,
                context.historicalStats
            );
            warnings.push(...historicalValidation.warnings);
            recommendations.push(...historicalValidation.recommendations);
            if (historicalValidation.severity === 'high') {
                severity = 'high';
            } else if (historicalValidation.severity === 'medium' && severity === 'low') {
                severity = 'medium';
            }
        }

        // 5. Statistical Anomalies
        const anomalyValidation = this.detectStatisticalAnomalies(results);
        warnings.push(...anomalyValidation.warnings);

        // 6. Context-Based Validation
        const contextValidation = this.validateContextRelevance(results, context.question);
        warnings.push(...contextValidation.warnings);

        return {
            isValid: warnings.length === 0,
            warnings: Array.from(new Set(warnings)), // Remove duplicates
            severity,
            recommendations: Array.from(new Set(recommendations)),
        };
    }

    private validateResultSize(
        results: Record<string, unknown>[]
    ): { warnings: string[]; severity: 'low' | 'medium' | 'high' } {
        const warnings: string[] = [];
        let severity: 'low' | 'medium' | 'high' = 'low';

        if (results.length === 0) {
            warnings.push("Query returned no results. The data may not exist or filters may be too restrictive.");
            severity = 'medium';
        } else if (results.length > this.MAX_SAFE_RESULTS) {
            warnings.push(
                `Result set is very large (${results.length.toLocaleString()} rows). ` +
                `This may indicate a missing LIMIT clause or overly broad query.`
            );
            severity = 'high';
        } else if (results.length === 1) {
            warnings.push("Query returned exactly 1 row. Verify this is the expected result.");
            severity = 'low';
        } else if (results.length > 50000) {
            warnings.push(
                `Large result set (${results.length.toLocaleString()} rows). ` +
                `Consider adding filters or pagination.`
            );
            severity = 'medium';
        }

        return { warnings, severity };
    }

    private validateDataQuality(
        results: Record<string, unknown>[]
    ): { warnings: string[]; recommendations: string[] } {
        const warnings: string[] = [];
        const recommendations: string[] = [];

        if (results.length === 0) {
            return { warnings, recommendations };
        }

        // Analyze first row for field types
        const sampleRow = results[0]!;
        const fields = Object.keys(sampleRow);

        // Check for null-heavy columns
        const nullCounts = new Map<string, number>();
        for (const field of fields) {
            let nullCount = 0;
            for (const row of results) {
                if (row[field] === null || row[field] === undefined) {
                    nullCount++;
                }
            }
            nullCounts.set(field, nullCount);

            const nullPercentage = (nullCount / results.length) * 100;
            if (nullPercentage > 50) {
                warnings.push(
                    `Field '${field}' has ${nullPercentage.toFixed(1)}% null values. ` +
                    `This may indicate data quality issues.`
                );
                recommendations.push(`Consider filtering out null values for '${field}' or investigating data source.`);
            }
        }

        // Check for duplicate rows
        const uniqueRows = new Set(results.map(row => JSON.stringify(row)));
        if (uniqueRows.size < results.length) {
            const duplicateCount = results.length - uniqueRows.size;
            warnings.push(
                `Found ${duplicateCount} duplicate rows (${((duplicateCount / results.length) * 100).toFixed(1)}%). ` +
                `Consider using DISTINCT or GROUP BY.`
            );
        }

        // Check for suspiciously uniform data
        if (results.length > 10) {
            for (const field of fields) {
                const uniqueValues = new Set(results.map(r => r[field]));
                if (uniqueValues.size === 1 && results.length > 100) {
                    warnings.push(
                        `Field '${field}' has the same value across all rows. ` +
                        `This may not provide useful insights.`
                    );
                }
            }
        }

        return { warnings, recommendations };
    }

    private validateSchemaConsistency(
        results: Record<string, unknown>[]
    ): { warnings: string[] } {
        const warnings: string[] = [];

        if (results.length === 0) {
            return { warnings };
        }

        // Check schema consistency across rows
        const firstRowKeys = new Set(Object.keys(results[0]!));
        const inconsistentRows: number[] = [];

        for (let i = 1; i < Math.min(results.length, 1000); i++) {
            const currentKeys = new Set(Object.keys(results[i]!));
            if (firstRowKeys.size !== currentKeys.size ||
                ![...firstRowKeys].every(key => currentKeys.has(key))) {
                inconsistentRows.push(i);
            }
        }

        if (inconsistentRows.length > 0) {
            warnings.push(
                `Detected ${inconsistentRows.length} rows with inconsistent schema. ` +
                `This may indicate data issues or complex query logic.`
            );
        }

        return { warnings };
    }

    private validateAgainstHistory(
        results: Record<string, unknown>[],
        historicalStats: HistoricalStats
    ): { warnings: string[]; recommendations: string[]; severity: 'low' | 'medium' | 'high' } {
        const warnings: string[] = [];
        const recommendations: string[] = [];
        let severity: 'low' | 'medium' | 'high' = 'low';

        // Compare row count with historical average
        const rowCountRatio = results.length / historicalStats.avgRowCount;

        if (rowCountRatio > this.ANOMALY_MULTIPLIER) {
            warnings.push(
                `Result count (${results.length.toLocaleString()}) is ${rowCountRatio.toFixed(1)}x ` +
                `higher than historical average (${historicalStats.avgRowCount.toLocaleString()}). ` +
                `This is a significant anomaly.`
            );
            severity = 'high';
            recommendations.push("Review query filters and date ranges for potential issues.");
        } else if (rowCountRatio > 3) {
            warnings.push(
                `Result count is ${rowCountRatio.toFixed(1)}x higher than typical. ` +
                `Verify this is expected.`
            );
            severity = 'medium';
        } else if (rowCountRatio < 0.1 && results.length > 0) {
            warnings.push(
                `Result count is significantly lower than typical ` +
                `(${results.length} vs avg ${historicalStats.avgRowCount.toLocaleString()}). ` +
                `Data may be incomplete.`
            );
            severity = 'medium';
            recommendations.push("Check if data source has recent data or if filters are too restrictive.");
        }

        // Validate numeric fields against typical ranges
        if (results.length > 0 && historicalStats.typicalRanges.size > 0) {
            for (const [field, [historicalMin, historicalMax]] of historicalStats.typicalRanges) {
                const values = results
                    .map(r => r[field])
                    .filter((v): v is number => typeof v === 'number' && !isNaN(v));

                if (values.length === 0) continue;

                const currentMax = Math.max(...values);
                const currentMin = Math.min(...values);

                if (currentMax > historicalMax * this.RANGE_DEVIATION_THRESHOLD) {
                    warnings.push(
                        `Field '${field}' max value (${currentMax.toLocaleString()}) exceeds ` +
                        `typical range (${historicalMax.toLocaleString()}) by ${((currentMax / historicalMax - 1) * 100).toFixed(0)}%.`
                    );
                    recommendations.push(`Investigate outliers in '${field}' field.`);
                }

                if (currentMin < historicalMin * 0.5 && historicalMin > 0) {
                    warnings.push(
                        `Field '${field}' min value (${currentMin.toLocaleString()}) is significantly ` +
                        `lower than typical minimum (${historicalMin.toLocaleString()}).`
                    );
                }
            }
        }

        return { warnings, recommendations, severity };
    }

    private detectStatisticalAnomalies(
        results: Record<string, unknown>[]
    ): { warnings: string[] } {
        const warnings: string[] = [];

        if (results.length < 10) {
            return { warnings }; // Not enough data for statistical analysis
        }

        const sampleRow = results[0];
        if (!sampleRow) return { warnings };

        // Analyze numeric fields for outliers
        for (const field of Object.keys(sampleRow)) {
            const values = results
                .map(r => r[field])
                .filter((v): v is number => typeof v === 'number' && !isNaN(v));

            if (values.length < 10) continue;

            // Calculate statistics
            const mean = values.reduce((a, b) => a + b, 0) / values.length;
            const variance = values.reduce((sum, val) => sum + Math.pow(val - mean, 2), 0) / values.length;
            const stdDev = Math.sqrt(variance);

            // Detect outliers (values beyond 3 standard deviations)
            const outliers = values.filter(v => Math.abs(v - mean) > 3 * stdDev);

            if (outliers.length > 0) {
                const outlierPercentage = (outliers.length / values.length) * 100;
                if (outlierPercentage > 5) {
                    warnings.push(
                        `Field '${field}' has ${outliers.length} outliers (${outlierPercentage.toFixed(1)}%). ` +
                        `Mean: ${mean.toFixed(2)}, Std Dev: ${stdDev.toFixed(2)}.`
                    );
                }
            }

            // Check for suspicious patterns (all zeros, all same value)
            const uniqueValues = new Set(values);
            if (uniqueValues.size === 1 && values.length > 50) {
                warnings.push(
                    `Field '${field}' has uniform values (${values[0]}). ` +
                    `This may indicate a data issue or constant field.`
                );
            }
        }

        return { warnings };
    }

    private validateContextRelevance(
        results: Record<string, unknown>[],
        question: string
    ): { warnings: string[] } {
        const warnings: string[] = [];

        if (results.length === 0) {
            return { warnings };
        }

        // Check if result columns seem relevant to the question
        const questionLower = question.toLowerCase();
        const resultFields = Object.keys(results[0]!);

        // Look for temporal fields if question mentions time
        const temporalKeywords = ['trend', 'over time', 'daily', 'monthly', 'yearly', 'growth', 'change'];
        const hasTemporalIntent = temporalKeywords.some(kw => questionLower.includes(kw));

        if (hasTemporalIntent) {
            const hasDateField = resultFields.some(field =>
                field.toLowerCase().includes('date') ||
                field.toLowerCase().includes('time') ||
                field.toLowerCase().includes('month') ||
                field.toLowerCase().includes('year')
            );

            if (!hasDateField) {
                warnings.push(
                    "Question asks about trends/time-series, but results don't contain obvious date fields. " +
                    "Results may not properly answer the question."
                );
            }
        }

        // Check for aggregation keywords
        const aggregationKeywords = ['total', 'sum', 'count', 'average', 'avg', 'max', 'min'];
        const hasAggregationIntent = aggregationKeywords.some(kw => questionLower.includes(kw));

        if (hasAggregationIntent && results.length > 1000) {
            warnings.push(
                "Question asks for aggregated data, but query returned many rows. " +
                "Consider using GROUP BY or aggregation functions."
            );
        }

        return { warnings };
    }

    getHistoricalStats(schemaName: string): HistoricalStats | undefined {
        return undefined;
    }
}

// Global validator instance
const resultValidator = new QueryResultValidator();

// =================================================================================
// QUERY PLAN ANALYSIS SYSTEM
// =================================================================================

interface QueryPlanResult {
    estimatedBytes: number;
    estimatedCost: number;
    shouldExecute: boolean;
    warnings: string[];
    costPerGB?: number;
    analysis?: {
        processedGB: number;
        billedGB: number;
        isFullTableScan: boolean;
    };
}

class QueryPlanAnalyzer {
    private readonly COST_PER_TB = 5; // BigQuery pricing: $5 per TB
    private readonly MAX_BYTES_THRESHOLD = 100 * 1024 * 1024 * 1024; // 100 GB
    private readonly WARNING_BYTES_THRESHOLD = 10 * 1024 * 1024 * 1024; // 10 GB
    private readonly GB = 1024 * 1024 * 1024;

    async analyzeQueryPlan(
        bigquery: BigQuery,
        sql: string
    ): Promise<QueryPlanResult> {
        try {
            console.log('[QueryPlanAnalyzer] Analyzing query plan...');

            // Get query plan without executing (dry run)
            const [job] = await bigquery.createQueryJob({
                query: sql,
                dryRun: true, // Don't execute, just analyze
            });

            const stats = job.metadata?.statistics?.query;

            if (!stats) {
                console.warn('[QueryPlanAnalyzer] No statistics available from dry run');
                return {
                    estimatedBytes: 0,
                    estimatedCost: 0,
                    shouldExecute: true,
                    warnings: ['Unable to analyze query plan - proceeding with caution'],
                };
            }

            const estimatedBytes = parseInt(stats.totalBytesProcessed ?? '0');
            const billedBytes = parseInt(stats.totalBytesBilled ?? stats.totalBytesProcessed ?? '0');
            const estimatedCost = this.calculateCost(estimatedBytes);
            const warnings: string[] = [];

            // Calculate GB for readability
            const processedGB = estimatedBytes / this.GB;
            const billedGB = billedBytes / this.GB;

            // Check for expensive queries
            if (estimatedBytes > this.WARNING_BYTES_THRESHOLD) {
                warnings.push(
                    `Query will process ${processedGB.toFixed(2)} GB of data ` +
                    `(estimated cost: $${estimatedCost.toFixed(4)})`
                );
            }

            // Check for very expensive queries
            if (estimatedBytes > this.MAX_BYTES_THRESHOLD) {
                warnings.push(
                    `⚠️ Query exceeds recommended threshold of 100 GB. ` +
                    `Consider adding filters or breaking into smaller queries.`
                );
            }

            // Check for full table scans
            const isFullTableScan = estimatedBytes === billedBytes && estimatedBytes > 0;
            if (isFullTableScan && processedGB > 1) {
                warnings.push(
                    'Query may be performing a full table scan. ' +
                    'Consider adding WHERE clauses or using partitioned/clustered tables.'
                );
            }

            // Determine if query should execute
            const shouldExecute = estimatedBytes < this.MAX_BYTES_THRESHOLD;

            console.log('[QueryPlanAnalyzer] Analysis complete:', {
                processedGB: processedGB.toFixed(2),
                billedGB: billedGB.toFixed(2),
                estimatedCost: `$${estimatedCost.toFixed(4)}`,
                shouldExecute,
                warningCount: warnings.length,
            });

            return {
                estimatedBytes,
                estimatedCost,
                shouldExecute,
                warnings,
                costPerGB: this.COST_PER_TB / 1024, // Cost per GB
                analysis: {
                    processedGB,
                    billedGB,
                    isFullTableScan,
                },
            };
        } catch (error) {
            console.error('[QueryPlanAnalyzer] Query plan analysis failed:', error);
            return {
                estimatedBytes: 0,
                estimatedCost: 0,
                shouldExecute: false,
                warnings: [`Query plan analysis failed: ${(error as Error).message}`],
            };
        }
    }

    private calculateCost(bytes: number): number {
        // BigQuery pricing: $5 per TB
        const TB = 1024 * 1024 * 1024 * 1024;
        return (bytes / TB) * this.COST_PER_TB;
    }

    /**
     * Analyze multiple queries and return aggregated costs
     */
    async analyzeMultipleQueries(
        bigquery: BigQuery,
        queries: { source: string; query: string }[]
    ): Promise<{
        totalEstimatedCost: number;
        totalEstimatedBytes: number;
        shouldExecuteAll: boolean;
        queryAnalysis: Array<{
            source: string;
            result: QueryPlanResult;
        }>;
    }> {
        console.log(`[QueryPlanAnalyzer] Analyzing ${queries.length} queries...`);

        const analysisResults = await Promise.all(
            queries.map(async ({ source, query }) => ({
                source,
                result: await this.analyzeQueryPlan(bigquery, query),
            }))
        );

        const totalEstimatedBytes = analysisResults.reduce(
            (sum, { result }) => sum + result.estimatedBytes,
            0
        );

        const totalEstimatedCost = analysisResults.reduce(
            (sum, { result }) => sum + result.estimatedCost,
            0
        );

        const shouldExecuteAll = analysisResults.every(({ result }) => result.shouldExecute);

        console.log('[QueryPlanAnalyzer] Multi-query analysis complete:', {
            totalQueries: queries.length,
            totalCost: `$${totalEstimatedCost.toFixed(4)}`,
            totalGB: (totalEstimatedBytes / this.GB).toFixed(2),
            shouldExecuteAll,
        });

        return {
            totalEstimatedCost,
            totalEstimatedBytes,
            shouldExecuteAll,
            queryAnalysis: analysisResults,
        };
    }

    /**
     * Get cost estimate summary for logging/display
     */
    formatCostSummary(result: QueryPlanResult): string {
        if (!result.analysis) {
            return `Cost: $${result.estimatedCost.toFixed(4)}`;
        }

        const { processedGB, billedGB, isFullTableScan } = result.analysis;

        let summary = `Processing ${processedGB.toFixed(2)} GB (billed: ${billedGB.toFixed(2)} GB) `;
        summary += `→ $${result.estimatedCost.toFixed(4)}`;

        if (isFullTableScan) {
            summary += ' ⚠️ Full table scan';
        }

        return summary;
    }
}

// Global analyzer instance
const queryPlanAnalyzer = new QueryPlanAnalyzer();

// =================================================================================
// HELPER FUNCTIONS
// =================================================================================

function enforceDayIntervals(sql: string): string {
    const conversions = [
        { pattern: /INTERVAL\s+(-?\d+)\s+YEARS?\b/gi, multiplier: 365 },
        { pattern: /INTERVAL\s+(-?\d+)\s+QUARTERS?\b/gi, multiplier: 90 },
        { pattern: /INTERVAL\s+(-?\d+)\s+MONTHS?\b/gi, multiplier: 30 },
        { pattern: /INTERVAL\s+(-?\d+)\s+WEEKS?\b/gi, multiplier: 7 },
    ] as const;

    let normalizedSql = sql;
    for (const { pattern, multiplier } of conversions) {
        normalizedSql = normalizedSql.replace(pattern, (_match, value) => {
            const numericValue = Number.parseInt(value, 10);
            const days = numericValue * multiplier;
            return `INTERVAL ${days} DAY`;
        });
    }
    return normalizedSql;
}

const TIME_KEYWORD_REGEXES = [
    /last\s+\d+/i,
    /past\s+\d+/i,
    /previous\s+\d+/i,
    /last\s+(?:day|week|month|quarter|year)s?/i,
    /past\s+(?:day|week|month|quarter|year)s?/i,
    /previous\s+(?:day|week|month|quarter|year)s?/i,
    /this\s+(?:day|week|month|quarter|year)/i,
    /today/i,
    /yesterday/i,
    /recent/i,
    /\b(?:january|february|march|april|may|june|july|august|september|october|november|december)\b/i,
    /\b\d{4}\b/,
];

function questionSpecifiesTime(question: string): boolean {
    return TIME_KEYWORD_REGEXES.some((regex) => regex.test(question));
}

function extractDateExpression(sql: string): string | null {
    const dateCall = /DATE\(\s*([\w.]+)\s*\)/i.exec(sql);
    if (dateCall?.[1]) {
        return `DATE(${dateCall[1].trim()})`;
    }
    const timestampColumn = /\b([a-zA-Z0-9_]+\.[a-zA-Z0-9_]*timestamp[a-zA-Z0-9_]*)\b/i.exec(sql);
    if (timestampColumn?.[1]) {
        return `DATE(${timestampColumn[1]})`;
    }
    const dateColumn = /\b([a-zA-Z0-9_]+\.[a-zA-Z0-9_]*date[a-zA-Z0-9_]*)\b/i.exec(sql);
    if (dateColumn?.[1]) {
        return dateColumn[1];
    }
    return null;
}

function whereClauseHasDateFilter(whereBody: string): boolean {
    return /(INTERVAL|CURRENT_DATE|CURRENT_TIMESTAMP|DATE_SUB|TIMESTAMP_SUB|DATE_ADD|TIMESTAMP_ADD|BETWEEN|\d{4}-\d{2}-\d{2})/i.test(whereBody);
}

function applyDefaultDateFilter(question: string, sql: string): string {
    if (questionSpecifiesTime(question)) {
        return sql;
    }

    const dateExpression = extractDateExpression(sql);
    if (!dateExpression) {
        return sql;
    }

    const filterCondition = `${dateExpression} >= DATE_SUB(CURRENT_DATE(), INTERVAL 7 DAY)`;
    const whereRegex = /WHERE\s+([\s\S]*?)(GROUP BY|ORDER BY|HAVING|QUALIFY|WINDOW|LIMIT|$)/i;
    const whereMatch = whereRegex.exec(sql);

    if (whereMatch) {
        const whereBody = (whereMatch[1] ?? "").trim();
        if (whereClauseHasDateFilter(whereBody)) {
            return sql;
        }

        const newWhereBody = whereBody.length > 0
            ? `${whereBody}\n    AND ${filterCondition}`
            : filterCondition;

        return sql.replace(whereRegex, (_match: string, _body: string, terminator: string) => {
            const suffix = terminator ?? "";
            return `WHERE ${newWhereBody}${suffix}`;
        });
    }

    const insertRegex = /(GROUP BY|ORDER BY|HAVING|QUALIFY|WINDOW|LIMIT)/i;
    const insertMatch = insertRegex.exec(sql);
    if (insertMatch && typeof insertMatch.index === "number") {
        const index = insertMatch.index;
        return `${sql.slice(0, index)}WHERE ${filterCondition}\n${sql.slice(index)}`;
    }

    return `${sql}\nWHERE ${filterCondition}`;
}

function isSpecificConnectionQuestion(question: string): boolean {
    const normalized = question.toLowerCase();
    const multiIndicators = [
        "all channel",
        "all account",
        "all property",
        "all profile",
        "across channel",
        "across account",
        "across property",
        "across profile",
        "every channel",
        "every account",
        "each channel",
        "each account",
    ];
    if (multiIndicators.some((term) => normalized.includes(term))) {
        return false;
    }

    const specificPatterns = [
        /\bchannel\s+(?:named\s+)?["'`]?([\w\s-]+)["'`]?/i,
        /\baccount\s+(?:named\s+)?["'`]?([\w\s-]+)["'`]?/i,
        /\bproperty\s+(?:named\s+)?["'`]?([\w\s-]+)["'`]?/i,
        /\bprofile\s+(?:named\s+)?["'`]?([\w\s-]+)["'`]?/i,
    ];

    return specificPatterns.some((pattern) => pattern.test(question));
}

function analyzeConnectionPreference(question: string): "combined" | "specific" {
    return isSpecificConnectionQuestion(question) ? "specific" : "combined";
}

type SourceSummary = { source: string; rowCount: number; hasError: boolean; error?: string };
type AggregatedResults = {
    combinedData: Record<string, unknown>[];
    sourceSummary: SourceSummary[];
    totalRows: number;
    failedSources: string[];
};

function choosePreferredSummary(summaries: SourceSummary[]): SourceSummary {
    if (summaries.length === 0) {
        throw new Error("Cannot choose a preferred summary from an empty list");
    }
    return summaries.reduce((best, current) => {
        if (best.hasError && !current.hasError) {
            return current;
        }
        if (!best.hasError && current.hasError) {
            return best;
        }
        if (!best.hasError && !current.hasError) {
            if (current.rowCount > best.rowCount) {
                return current;
            }
            if (current.rowCount === 0 && best.rowCount === 0) {
                return best;
            }
            return best;
        }
        if (best.hasError && current.hasError) {
            return current.rowCount > best.rowCount ? current : best;
        }
        return best;
    });
}

// New helper function to build contextual question
function buildContextualQuestion(context: {
    currentQuestion: string;
    previousQuestions: string[];
    previousInsight?: { data: Record<string, unknown>[]; query: string; };
}): string {
    if (context.previousQuestions.length === 0) {
        return context.currentQuestion;
    }

    let contextualPrompt = "**CONVERSATION CONTEXT:**\n";

    // Add previous questions for context
    context.previousQuestions.slice(-3).forEach((prevQ, index) => {
        contextualPrompt += `Previous Question ${index + 1}: "${prevQ}"\n`;
    });

    // Add info about previous data if available
    if (context.previousInsight) {
        contextualPrompt += `\nPrevious Analysis: Found ${context.previousInsight.data.length} rows of data\n`;
        contextualPrompt += `Previous Query Context: ${context.previousInsight.query.slice(0, 200)}...\n`;
    }

    contextualPrompt += `\n**CURRENT QUESTION:** "${context.currentQuestion}"\n\n`;
    contextualPrompt += "Please generate a query that answers the current question while being aware of the conversation context above.";

    return contextualPrompt;
}

function refineAggregatedResults(
    question: string,
    results: AggregatedResults,
    connectionsBySchema: Map<string, Connection>,
): { refined: AggregatedResults; activeSources: Set<string> } {
    if (results.sourceSummary.length === 0) {
        return { refined: results, activeSources: new Set<string>() };
    }

    const preference = analyzeConnectionPreference(question);
    if (preference === "combined") {
        return {
            refined: results,
            activeSources: new Set(results.sourceSummary.map(summary => summary.source)),
        };
    }

    const groupedByService = new Map<string, SourceSummary[]>();
    for (const summary of results.sourceSummary) {
        const connection = connectionsBySchema.get(summary.source);
        const serviceKey = connection?.serviceName ?? summary.source;
        if (!groupedByService.has(serviceKey)) {
            groupedByService.set(serviceKey, []);
        }
        groupedByService.get(serviceKey)!.push(summary);
    }

    const allowedSources = new Set<string>();
    for (const summaries of groupedByService.values()) {
        const preferred = choosePreferredSummary(summaries);
        allowedSources.add(preferred.source);
    }

    const filteredCombinedData = results.combinedData.filter(row => {
        const rowSource = row._source;
        return typeof rowSource !== 'string' || allowedSources.has(rowSource);
    });

    const filteredSourceSummary = results.sourceSummary.filter(summary => allowedSources.has(summary.source));
    const filteredFailedSources = results.failedSources.filter(source => allowedSources.has(source));

    return {
        refined: {
            combinedData: filteredCombinedData,
            sourceSummary: filteredSourceSummary,
            totalRows: filteredCombinedData.length,
            failedSources: filteredFailedSources,
        },
        activeSources: allowedSources,
    };
}


// =================================================================================
// 2. CORE PIPELINE STEPS
// =================================================================================

async function getUserConnections(db: any, userId: string) {
    const userConnections = await db.query.connections.findMany({ where: eq(connections.userId, userId) });
    if (userConnections.length === 0) {
        throw new ValidationError("No data connections found. Please connect a data source first.");
    }
    return {
        allConnections: userConnections,
        connectionsBySchema: new Map<string, Connection>(userConnections.map((c: Connection) => [c.schemaName, c]))
    };
}

async function selectSourcesWithAI(genAI: GoogleGenerativeAI, userQuestion: string, userConnections: Connection[]): Promise<string[]> {
    // Use LangChain for improved source selection
    try {
        return await sqlGenerator.selectSourcesWithAI(userQuestion, userConnections);
    } catch (error) {
        console.error("[LangChain] Source selection error, using fallback:", error);
        // Fallback to original implementation
        const sourceDescriptions = userConnections.map(conn =>
            JSON.stringify({
                serviceName: conn.serviceName,
                schemaName: conn.schemaName,
            })
        ).join('\n');

        const prompt = `You are an expert data routing agent. Your task is to select the most relevant data sources to answer a user's question based on their available connections. Your response must be a valid JSON array of "schemaName" values.

USER QUESTION:
"${userQuestion}"

AVAILABLE DATA SOURCES (with descriptions):
${sourceDescriptions}

SELECTION CRITERIA:
1.  **Analyze Intent:** Carefully analyze the user's question to identify key entities, metrics, and any specified services (e.g., "YouTube," "AdWords," "Stripe").
2.  **Match Context:** Compare the user's intent with the "serviceName" and "description" of each available data source.
3.  **Generalization Rule:** If the user asks a question that implies aggregation across multiple accounts of the same service (e.g., "total views across all my channels," "compare performance of every account"), you MUST select all sources where the "serviceName" matches the requested service.
4.  **Output Format:** Your final output must be ONLY a valid JSON array containing the "schemaName" strings of the selected sources. If no source is relevant, return an empty array: [].

JSON Response:`;
        try {
            const model = genAI.getGenerativeModel({ model: "gemini-flash-latest" });
            const result = await model.generateContent(prompt);
            const responseText = result.response.text();
            const parsedSchemas = parseSchemaSelection(responseText);
            const userSchemaNames = new Set(userConnections.map(c => c.schemaName));
            return parsedSchemas.filter(schema => userSchemaNames.has(schema));
        } catch (error) {
            console.error("AI source selection fallback also failed:", error);
            throw new LLMError("The AI failed to identify the correct data sources for your question.");
        }
    }
}

function parseSchemaSelection(rawResponse: string): string[] {
    const cleaned = rawResponse.trim();
    const fenceMatch = /```(?:json)?\s*([\s\S]*?)\s*```/i.exec(cleaned);
    const candidate = fenceMatch ? fenceMatch[1]?.trim() ?? "" : cleaned;
    const jsonSlice = extractJsonArray(candidate);
    if (!jsonSlice) { throw new SyntaxError("Model response did not contain a valid JSON array."); }
    const parsed = JSON.parse(jsonSlice);
    if (!Array.isArray(parsed)) { throw new SyntaxError("Model response JSON is not an array."); }
    const strings = parsed.filter((item): item is string => typeof item === "string" && item.trim().length > 0).map(item => item.trim());
    return Array.from(new Set(strings));
}

function extractJsonArray(text: string): string | null {
    const trimmed = text.trim();
    const directAttempt = tryParseJsonArray(trimmed);
    if (directAttempt) return directAttempt;
    const firstBracket = trimmed.indexOf('[');
    const lastBracket = trimmed.lastIndexOf(']');
    if (firstBracket !== -1 && lastBracket !== -1 && lastBracket > firstBracket) {
        const slice = trimmed.slice(firstBracket, lastBracket + 1);
        const sliceAttempt = tryParseJsonArray(slice);
        if (sliceAttempt) return sliceAttempt;
    }
    return null;
}

function tryParseJsonArray(candidate: string): string | null {
    try {
        const parsed = JSON.parse(candidate);
        return Array.isArray(parsed) ? candidate : null;
    } catch {
        return null;
    }
}

async function assessDataVolume(bigquery: BigQuery, schemas: string[], projectId: string): Promise<string[]> {
    const assessmentPromises = schemas.map(async (schemaName) => {
        try {
            const query = `SELECT COUNT(*) as table_count FROM \`${projectId}.${schemaName}.INFORMATION_SCHEMA.TABLES\` WHERE table_type = 'BASE TABLE'`;
            const [rows] = await bigquery.query({ query });
            return { schemaName, hasData: (rows[0]?.table_count ?? 0) > 0 };
        } catch (error) {
            return { schemaName, hasData: false };
        }
    });
    const results = await Promise.all(assessmentPromises);
    return results.filter(r => r.hasData).map(r => r.schemaName);
}

async function discoverSchemas(bigquery: BigQuery, schemas: string[], projectId: string) {
    const schemaPromises = schemas.map(async (schemaName) => {
        const tableSchemas = await getTableSchemas(bigquery, schemaName, projectId);
        return { source: schemaName, schemas: tableSchemas };
    });
    const results = await Promise.all(schemaPromises);
    return results.filter(s => s.schemas.length > 0);
}

async function generateSQL(
    genAI: GoogleGenerativeAI,
    question: string,
    sourceSchemas: { source: string; schemas: TableSchema[] }[],
    projectId: string,
    conversationContext?: {
        currentQuestion: string;
        previousQuestions: string[];
        previousInsight?: {
            data: Record<string, unknown>[];
            query: string;
        };
    }
) {
    const sqlPromises = sourceSchemas.map(async ({ source: schemaName, schemas }) => {
        try {
            // Enhanced context for SQL generation
            const contextualQuestion = conversationContext ?
                buildContextualQuestion(conversationContext) : question;

            console.log(`[SQL Generation] For ${schemaName}:`, {
                originalQuestion: question,
                hasContext: !!conversationContext,
                previousQuestions: conversationContext?.previousQuestions.length ?? 0,
                usingContextualQuestion: !!conversationContext,
            });

            // Use LangChain for SQL generation with enhanced context
            const rawSql = await sqlGenerator.generateSQL(
                contextualQuestion, // Pass enhanced question with context
                schemas,
                projectId,
                schemaName,
                false // Use fast model by default to avoid rate limits
            );

            const normalizedSql = enforceDayIntervals(rawSql);
            // Post-generation enforcement of business logic
            const safeSql = applyDefaultDateFilter(question, normalizedSql);
            const flexibleSql = applyFlexibleNameFilters(question, safeSql);

            // SECURITY: Validate the generated SQL
            const allowedTables = schemas.map(t => t.tableName);
            const validationResult = await sqlValidator.validateSQL(
                flexibleSql,
                allowedTables,
                projectId,
                schemaName
            );

            if (!validationResult.isValid) {
                console.error(`SQL validation failed for ${schemaName}:`, validationResult.errors);
                throw new SQLValidationError(
                    `Generated query failed security validation: ${validationResult.errors.join(', ')}`
                );
            }

            if (validationResult.warnings.length > 0) {
                console.warn(`SQL validation warnings for ${schemaName}:`, validationResult.warnings);
            }

            // Use the sanitized SQL
            return { source: schemaName, query: validationResult.sanitized, schemaName };
        } catch (error) {
            console.error(`Error generating SQL for ${schemaName}:`, error);
            if (error instanceof SQLValidationError) {
                throw error;
            }
            return null;
        }
    });
    const results = await Promise.all(sqlPromises);
    return results.filter((q): q is { source: string; query: string; schemaName: string } => q !== null);
}

async function executeAndAggregateQueries(bigquery: BigQuery, queries: { source: string; query: string }[]) {
    // Analyze query plans before execution
    console.log('[Pipeline] Analyzing query plans before execution...');
    const planAnalysis = await queryPlanAnalyzer.analyzeMultipleQueries(bigquery, queries);

    // Log cost estimates
    console.log('[Pipeline] Query cost analysis:', {
        totalCost: `$${planAnalysis.totalEstimatedCost.toFixed(4)}`,
        totalGB: (planAnalysis.totalEstimatedBytes / (1024 * 1024 * 1024)).toFixed(2),
        shouldExecuteAll: planAnalysis.shouldExecuteAll,
    });

    // Check if any queries exceed thresholds
    if (!planAnalysis.shouldExecuteAll) {
        const expensiveQueries = planAnalysis.queryAnalysis.filter(q => !q.result.shouldExecute);
        console.warn('[Pipeline] Some queries exceed cost/size thresholds:', expensiveQueries.map(q => ({
            source: q.source,
            warnings: q.result.warnings,
        })));

        // For now, we'll warn but still execute. In production, you might want to:
        // 1. Block execution entirely
        // 2. Require user confirmation
        // 3. Automatically optimize the query
    }

    // Log individual query costs
    for (const { source, result } of planAnalysis.queryAnalysis) {
        const costSummary = queryPlanAnalyzer.formatCostSummary(result);
        console.log(`[Pipeline] ${source}: ${costSummary}`);

        if (result.warnings.length > 0) {
            console.warn(`[Pipeline] ${source} warnings:`, result.warnings);
        }
    }

    // Execute queries
    const results = await Promise.all(queries.map(async ({ source, query }) => {
        try {
            const [data] = await bigquery.query({ query });
            return { source, data, error: null };
        } catch (error) {
            return { source, data: [], error: (error as Error).message };
        }
    }));
    const combinedData: Record<string, unknown>[] = [];
    const sourceSummary: { source: string; rowCount: number; hasError: boolean; error?: string }[] = [];
    const failedSources: string[] = [];
    for (const res of results) {
        if (res.error) {
            failedSources.push(res.source);
            sourceSummary.push({ source: res.source, rowCount: 0, hasError: true, error: res.error });
        } else {
            combinedData.push(...res.data.map(row => ({ ...(row as Record<string, unknown>), _source: res.source })));
            sourceSummary.push({ source: res.source, rowCount: res.data.length, hasError: false });
        }
    }

    return {
        combinedData,
        sourceSummary,
        totalRows: combinedData.length,
        failedSources,
        costAnalysis: {
            totalEstimatedCost: planAnalysis.totalEstimatedCost,
            totalEstimatedBytes: planAnalysis.totalEstimatedBytes,
            totalEstimatedGB: (planAnalysis.totalEstimatedBytes / (1024 * 1024 * 1024)),
            queryCosts: planAnalysis.queryAnalysis.map(q => ({
                source: q.source,
                costUSD: q.result.estimatedCost,
                processedGB: q.result.analysis?.processedGB ?? 0,
                warnings: q.result.warnings,
            })),
        },
    };
}

// [ENHANCEMENT] Function signature updated to accept dynamic persona and domain.
async function generateStructuredInsights(
    genAI: GoogleGenerativeAI,
    question: string,
    queryResults: Record<string, unknown>[],
    sourceNames: string,
    tableSchemas: TableSchema[],
    domain: string,
    persona: string,
) {
    const sampleData = JSON.stringify(queryResults.slice(0, 20), null, 2);
    const tableContext = tableSchemas.map(t => t.tableName).join(', ');

    // [ENHANCEMENT] The prompt now uses dynamic persona and domain, and provides clearer narrative guidelines.
    const prompt = `You are ${persona}. Your mission is to transform raw data into a clear, insightful, and visually compelling narrative for a business user. Your SOLE output MUST be a single, valid JSON array of "content blocks" that directly answers the user's question.

**Primary Context:**

*   **User's Question:** "${question}"
*   **Data Domain:** "${domain}"
*   **Data Summary:** (A sample of ${queryResults.length} total rows from the query)
    ${sampleData}

**Narrative Construction Guidelines:**

1.  **Answer Directly:** Begin with the most direct answer to the question. This is often a Key Performance Indicator (\`kpi\`) for a "what is" question or a concise summary (\`text\`) for a "why" or "how" question.
2.  **Visualize Evidence:** ALWAYS provide visual proof for your answer using a \`chart\` or a \`table\`. The goal is to show, not just tell.
    *   Use a \`line\` or \`bar\` chart for time-series data or comparisons.
    *   Use a \`pie\` or \`doughnut\` chart for proportional data.
    *   Use a \`table\` for ranked lists or detailed breakdowns.
3.  **Provide Insight:** Conclude with a brief \`text\` block that explains what the data means in the context of the user's question. You can highlight key takeaways, identify trends, or suggest potential next steps.
4.  **Be Economical:** Do not create more blocks than necessary. If a single chart and a sentence of text can answer the question, that is preferable to a long, complex response.

**Output Schema:**

Your output MUST be a single, valid JSON array of content blocks. The available block types are:
1.  Text Block: { "type": "text", "content": "Markdown-enabled text." }
2.  KPI Block: { "type": "kpi", "content": { "title": "...", "value": ..., "change": "...", "changeType": "..." } }
3.  Table Block: { "type": "table", "content": { "title": "...", "headers": [...], "rows": [...] } }
4.  Chart Block: { "type": "chart", "content": { "title": "...", "chartType": "...", "data": {...} } }

Construct the JSON response now.`;

    try {
        const model = genAI.getGenerativeModel({
            model: "gemini-2.5-pro", // Using a powerful model for better chart/table generation
            generationConfig: { responseMimeType: "application/json" }
        });
        const result = await model.generateContent(prompt);
        return JSON.parse(result.response.text()) as InsightBlock[];
    } catch (error) {
        console.error("Error generating or parsing structured insights:", error);
        return [{ type: 'text', content: `**Error:** The AI analysis failed. However, ${queryResults.length} rows of data were retrieved.` } satisfies TextBlock];
    }
}


function convertInsightsToStreamdown(insights: InsightBlock[]): string {
    const streamdownParts: string[] = [];

    for (const block of insights) {
        switch (block.type) {
            case 'text':
                streamdownParts.push(block.content);
                break;
            case 'kpi':
                const { title, value, change, changeType } = block.content;
                let kpiString = `### ${title}\n**${value}**`;
                if (change) {
                    const icon = changeType === 'positive' ? '↑' : changeType === 'negative' ? '↓' : '';
                    kpiString += `\n*${icon} ${change}*`;
                }
                streamdownParts.push(kpiString);
                break;
            case 'table':
                {
                    const tableJson = {
                        title: block.content.title,
                        columns: block.content.headers.map(header => ({ name: header })),
                        rows: block.content.rows,
                    };
                    streamdownParts.push(`<sd-table>${JSON.stringify(tableJson)}</sd-table>`);
                }
                break;
            case 'chart':
                {
                    const chartJson = {
                        ...block.content,
                    };
                    streamdownParts.push(`<sd-chart>${JSON.stringify(chartJson)}</sd-chart>`);
                }
                break;
        }
    }

    return streamdownParts.join('\n\n---\n\n');
}
async function getTableSchemas(bigquery: BigQuery, schemaName: string, projectId: string): Promise<TableSchema[]> {
    try {
        const columnQuery = `
            SELECT table_name, column_name, data_type, is_nullable
            FROM \`${projectId}.${schemaName}.INFORMATION_SCHEMA.COLUMNS\`
            WHERE table_name IS NOT NULL ORDER BY table_name, ordinal_position;`;
        const [columnRows] = await bigquery.query({ query: columnQuery });
        if (!columnRows.length) return [];
        const tableMap = new Map<string, TableSchema>();
        for (const row of columnRows as any[]) {
            if (!tableMap.has(row.table_name)) {
                tableMap.set(row.table_name, { tableName: row.table_name, columns: [] });
            }
            tableMap.get(row.table_name)!.columns.push({
                columnName: row.column_name,
                dataType: row.data_type,
                isNullable: row.is_nullable,
            });
        }
        return Array.from(tableMap.values());
    } catch (error) {
        console.error(`Error getting table schemas for ${schemaName}:`, error);
        return [];
    }
}

function shouldConvertLiteral(literal: string, lowerQuestion: string): boolean {
    const trimmed = literal.trim();
    if (trimmed.length < 2) {
        return false;
    }

    const normalized = trimmed.toLowerCase();

    if (!/[a-z]/i.test(trimmed)) {
        return false;
    }

    if (!lowerQuestion.includes(normalized)) {
        return false;
    }

    if (/\d{4}-\d{2}-\d{2}/.test(trimmed)) {
        return false;
    }

    if (/^\d+$/.test(trimmed)) {
        return false;
    }

    if (/["%_]/.test(trimmed)) {
        return false;
    }

    return true;
}

function applyFlexibleNameFilters(question: string, sql: string): string {
    const lowerQuestion = question.toLowerCase();

    const eqLowerPattern = /LOWER\(\s*([^\)]+?)\s*\)\s*=\s*'([^']+)'/gi;
    let transformed = sql.replace(eqLowerPattern, (match, columnExpr, literal) => {
        if (!shouldConvertLiteral(literal, lowerQuestion)) {
            return match;
        }
        const normalizedLiteral = literal.trim().toLowerCase();
        return `LOWER(${columnExpr.trim()}) LIKE '%${normalizedLiteral}%'`;
    });

    const eqPattern = /\b([A-Za-z0-9_.]+)\s*=\s*'([^']+)'/gi;
    transformed = transformed.replace(eqPattern, (match, column, literal) => {
        if (!shouldConvertLiteral(literal, lowerQuestion)) {
            return match;
        }
        const normalizedLiteral = literal.trim().toLowerCase();
        return `LOWER(${column.trim()}) LIKE '%${normalizedLiteral}%'`;
    });

    return transformed;
}

export async function POST(request: Request) {
    try {
        // Get authenticated session
        const session = await auth();
        if (!session?.user?.id) {
            return NextResponse.json(
                { error: "Unauthorized" },
                { status: 401 }
            );
        }

        const userId = session.user.id;

        // Parse request body to get message and chatId
        const body = await request.json() as { message?: string; chatId?: string };
        const message = body.message;
        const chatId = body.chatId;

        if (!message || typeof message !== 'string') {
            return NextResponse.json(
                { error: "Message is required and must be a string" },
                { status: 400 }
            );
        }

        // Create or validate chat BEFORE streaming starts
        let currentChatId = chatId;

        try {
            // Create or validate chat immediately using tRPC
            if (!currentChatId || currentChatId === 'new') {
                // Create a new chat right away
                const newChat = await db.insert(chats).values({
                    userId,
                    title: message.slice(0, 100), // Use first 100 chars of message as title
                }).returning();
                currentChatId = newChat[0]!.id;
                console.log("[Chat API] Created new chat immediately", { chatId: currentChatId });
            } else {
                // Validate that the chat belongs to the user
                const existingChat = await db.query.chats.findFirst({
                    where: (chat, { eq, and }) => and(
                        eq(chat.id, currentChatId!),
                        eq(chat.userId, userId)
                    ),
                });

                if (!existingChat) {
                    return NextResponse.json(
                        { error: "Chat not found or unauthorized" },
                        { status: 404 }
                    );
                }

                // Update the chat's updatedAt timestamp
                await db.update(chats)
                    .set({ updatedAt: new Date() })
                    .where(eq(chats.id, currentChatId));

                console.log("[Chat API] Using existing chat", { chatId: currentChatId });
            }

            // Save user message to database immediately
            await db.insert(messages).values({
                chatId: currentChatId,
                role: 'user',
                content: message,
            });
            console.log("[Chat API] Saved user message", { chatId: currentChatId });

        } catch (error) {
            console.error("[Chat API] Error creating/validating chat:", error);
            return NextResponse.json(
                { error: "Failed to create or access chat" },
                { status: 500 }
            );
        }

        // Create progress stream for SSE
        const progressStream = new ProgressStream();
        const stream = progressStream.getStream();

        // Start async processing
        void (async () => {
            try {
                console.log("[AskPipeline] Starting pipeline", { userId, messagePreview: message.slice(0, 80), chatId: currentChatId });

                // NEW: Get conversation context
                progressStream.sendProgress('context-analysis', 'Analyzing conversation context...', 3);
                const conversationContext = await conversationMemory.getConversationContext(currentChatId);
                const isContextual = await conversationMemory.isContextualQuestion(message, conversationContext);

                console.log("[AskPipeline] Context analysis", {
                    isContextual,
                    hasRecentMessages: conversationContext.recentMessages.length > 0,
                    hasLastInsight: !!conversationContext.lastInsight,
                });

                // NEW: Try to answer with existing context first
                if (isContextual && conversationContext.lastInsight) {
                    progressStream.sendProgress('contextual-response', 'Generating response from previous insights...', 15);

                    if (!env.GOOGLE_GENERATIVE_AI_API_KEY) {
                        throw new Error("GEMINI_API_KEY environment variable is not set.");
                    }
                    const genAI = new GoogleGenerativeAI(env.GOOGLE_GENERATIVE_AI_API_KEY);
                    const contextualGenerator = new ContextualResponseGenerator(genAI);

                    const contextualResponse = await contextualGenerator.generateContextualResponse(
                        message,
                        conversationContext
                    );

                    if (!contextualResponse.requiresNewQuery) {
                        console.log("[AskPipeline] Answered using conversation context, generating rich insights...");

                        // Use generateStructuredInsights with existing data for richer contextual responses
                        progressStream.sendProgress('contextual-insights', 'Creating visualizations from existing data...', 50);

                        const contextualInsights = await generateStructuredInsights(
                            genAI,
                            message,
                            conversationContext.lastInsight.data,
                            conversationContext.lastInsight.sourceResults
                                .map((sr: Record<string, unknown>) => (sr.serviceName as string) ?? (sr.source as string))
                                .join(', '),
                            [], // No table schemas needed for contextual analysis
                            'Contextual Data Analysis',
                            'a Data Analyst specializing in follow-up analysis'
                        );

                        const contextualStreamdown = convertInsightsToStreamdown(contextualInsights);

                        // Save contextual message to database
                        await db.insert(messages).values({
                            chatId: currentChatId,
                            role: 'assistant',
                            content: message,
                            streamdown: contextualStreamdown,
                            data: conversationContext.lastInsight.data,
                            isContextual: true,
                            contextUsed: conversationContext.lastInsight,
                        });

                        // Send contextual result with rich insights
                        progressStream.sendResult({
                            chatId: currentChatId,
                            streamdown: contextualStreamdown,
                            insights: contextualInsights,
                            data: conversationContext.lastInsight.data,
                            isContextual: true,
                            contextUsed: true,
                        });
                        return;
                    }

                    console.log('[AskPipeline] Context insufficient for existing data, falling back to context-aware new queries', {
                        reason: contextualResponse.reasoning,
                        previousQuestions: conversationContext.recentMessages.length,
                        hasPreviousData: !!conversationContext.lastInsight,
                    });
                }

                // Continue with original pipeline WITH conversation context awareness
                progressStream.sendProgress('initialization', 'Starting enhanced analysis with conversation context...', 5);

                const { allConnections, connectionsBySchema } = await getUserConnections(db, userId);
                progressStream.sendProgress('connections', 'Loading your data connections...', 10);
                console.log("[AskPipeline] Loaded user connections", {
                    count: allConnections.length,
                    schemas: allConnections.map((c: Connection) => c.schemaName),
                });

                if (!env.GOOGLE_GENERATIVE_AI_API_KEY) {
                    throw new Error("GEMINI_API_KEY environment variable is not set.");
                }
                const genAI = new GoogleGenerativeAI(env.GOOGLE_GENERATIVE_AI_API_KEY);

                progressStream.sendProgress('source-selection', 'Identifying relevant data sources...', 20);
                const requestedSchemaNames = await selectSourcesWithAI(genAI, message, allConnections);
                console.log("[AskPipeline] AI selected schemas", { requestedSchemaNames });
                if (requestedSchemaNames.length === 0) {
                    throw new ValidationError("Could not identify any relevant data sources for your question.");
                }

                progressStream.sendProgress('schema-discovery', 'Analyzing data structure...', 35);
                const credentials = env.GOOGLE_CREDENTIALS ? JSON.parse(Buffer.from(env.GOOGLE_CREDENTIALS, 'base64').toString()) : undefined;
                const bigquery = new BigQuery({ projectId: env.GOOGLE_CLOUD_PROJECT_ID, credentials });

                const schemasWithData = await assessDataVolume(bigquery, requestedSchemaNames, env.GOOGLE_CLOUD_PROJECT_ID);
                console.log("[AskPipeline] Schemas with data", { schemasWithData });
                if (schemasWithData.length === 0) {
                    throw new ValidationError("The relevant data sources are connected but contain no data.");
                }

                const validSourceSchemas = await discoverSchemas(bigquery, schemasWithData, env.GOOGLE_CLOUD_PROJECT_ID);
                console.log("[AskPipeline] Discovered schema details", {
                    sources: validSourceSchemas.map(({ source, schemas }) => ({
                        source,
                        tableCount: schemas.length,
                    })),
                });
                if (validSourceSchemas.length === 0) {
                    throw new ValidationError("No schema information could be found for the selected data sources.");
                }

                progressStream.sendProgress('query-generation', 'Generating context-aware queries...', 50);

                // Build conversation context for SQL generation if we have context
                const queryGenerationContext = isContextual && conversationContext ? {
                    currentQuestion: message,
                    previousQuestions: conversationContext.recentMessages
                        .filter(msg => msg.role === 'user')
                        .map(msg => msg.content)
                        .slice(-3), // Last 3 user questions
                    previousInsight: conversationContext.lastInsight ? {
                        data: conversationContext.lastInsight.data,
                        query: conversationContext.lastInsight.query ?? '',
                    } : undefined,
                } : undefined;

                console.log('[AskPipeline] Query generation context:', {
                    hasContext: !!queryGenerationContext,
                    currentQuestion: message.slice(0, 100),
                    previousQuestionsCount: queryGenerationContext?.previousQuestions.length ?? 0,
                    hasPreviousInsight: !!queryGenerationContext?.previousInsight,
                });

                const sqlQueries = await generateSQL(
                    genAI,
                    message,
                    validSourceSchemas,
                    env.GOOGLE_CLOUD_PROJECT_ID,
                    queryGenerationContext // Pass conversation context for enhanced generation
                );
                console.log("[AskPipeline] Generated SQL queries", {
                    totalQueries: sqlQueries.length,
                    sources: sqlQueries.map((query) => query.source),
                });
                if (sqlQueries.length === 0) {
                    throw new LLMError("The AI could not generate a valid query for your question.");
                }

                progressStream.sendProgress('data-retrieval', 'Fetching data from sources...', 65);
                const { refined: aggregatedResults, activeSources } = refineAggregatedResults(message, await executeAndAggregateQueries(bigquery, sqlQueries), connectionsBySchema);
                console.log("[AskPipeline] Aggregated query results", {
                    totalRows: aggregatedResults.totalRows,
                    activeSources: Array.from(activeSources),
                    failedSources: aggregatedResults.failedSources,
                });

                const filteredSqlQueries = activeSources.size > 0
                    ? sqlQueries.filter(query => activeSources.has(query.schemaName))
                    : sqlQueries;

                const relevantSourceSchemas = activeSources.size > 0
                    ? validSourceSchemas.filter(schema => activeSources.has(schema.source))
                    : validSourceSchemas;

                progressStream.sendProgress('validation', 'Validating data quality...', 75);
                // Determine primary schema for validation
                const primaryQuery = filteredSqlQueries[0];
                const primarySchemaName = primaryQuery?.schemaName ?? requestedSchemaNames[0] ?? "";

                // Validate query results for anomalies
                const historicalStats = resultValidator.getHistoricalStats(primarySchemaName);
                const validationResult = resultValidator.validateResults(aggregatedResults.combinedData, {
                    question: message,
                    schemaName: primarySchemaName,
                    historicalStats,
                });

                if (!validationResult.isValid) {
                    console.warn("[AskPipeline] Result validation warnings", {
                        severity: validationResult.severity,
                        warnings: validationResult.warnings,
                        recommendations: validationResult.recommendations,
                    });
                } else {
                    console.log("[AskPipeline] Result validation passed");
                }

                progressStream.sendProgress('insight-generation', 'Creating insights and visualizations...', 85);
                const allTableSchemas = relevantSourceSchemas.flatMap(s => s.schemas);
                const sourceNamesForInsights = aggregatedResults.sourceSummary.map(s => connectionsBySchema.get(s.source)?.serviceName ?? s.source).join(', ');

                // [ENHANCEMENT] Dynamically determine the domain and persona for the insight generation prompt.
                const primaryConnection = primaryQuery ? connectionsBySchema.get(primaryQuery.schemaName) : undefined;
                const primaryService = primaryConnection?.serviceName ?? '';

                const serviceToDomainMap: Record<string, string> = {
                    'google-analytics': 'Marketing Analytics',
                    'google-ads': 'Advertising Performance',
                    'facebook-ads': 'Social Media Advertising',
                    'stripe': 'Financial Performance',
                    'salesforce': 'Sales & CRM',
                };
                const dynamicDomain = serviceToDomainMap[primaryService] ?? 'General Business';
                const dynamicPersona = `a Principal ${dynamicDomain} Analyst`;
                console.log("[AskPipeline] Generating insights", {
                    dynamicDomain,
                    dynamicPersona,
                    sampleRowCount: aggregatedResults.combinedData.length,
                });

                const insights = await generateStructuredInsights(
                    genAI,
                    message,
                    aggregatedResults.combinedData,
                    sourceNamesForInsights,
                    allTableSchemas,
                    dynamicDomain, // Pass dynamic domain
                    dynamicPersona   // Pass dynamic persona
                );
                console.log("[AskPipeline] Insight generation complete", {
                    blockCount: insights.length,
                    blockTypes: insights.map((block) => block.type),
                });

                progressStream.sendProgress('finalization', 'Preparing results...', 95);
                const streamdownResponse = convertInsightsToStreamdown(insights);

                console.log("[AskPipeline] Pipeline complete", {
                    primarySchemaName,
                    dataVolume: aggregatedResults.totalRows,
                });

                const queryString = filteredSqlQueries.map(q => {
                    const connection = connectionsBySchema.get(q.schemaName);
                    const serviceName = connection?.serviceName ?? q.schemaName;
                    return `--- Query for ${serviceName} (${q.schemaName}) ---\n${q.query}`;
                }).join('\n\n');

                const sourceResultsWithServiceName = aggregatedResults.sourceSummary.map(summary => ({
                    ...summary,
                    serviceName: connectionsBySchema.get(summary.source)?.serviceName ?? summary.source,
                }));

                // Save assistant message to database
                await db.insert(messages).values({
                    chatId: currentChatId,
                    role: 'assistant',
                    content: message, // Store the original question
                    streamdown: streamdownResponse,
                    data: aggregatedResults.combinedData,
                    query: queryString,
                    sourceResults: sourceResultsWithServiceName,
                    isContextual: isContextual,
                    contextUsed: isContextual ? conversationContext.lastInsight : null,
                });

                // Send final result
                progressStream.sendResult({
                    chatId: currentChatId,
                    streamdown: streamdownResponse,
                    insights,
                    query: queryString,
                    data: aggregatedResults.combinedData,
                    sourceResults: sourceResultsWithServiceName,
                    validation: {
                        isValid: validationResult.isValid,
                        warnings: validationResult.warnings,
                        severity: validationResult.severity,
                        recommendations: validationResult.recommendations,
                    },
                    isContextual,
                });

            } catch (error) {
                console.error("[AskPipeline] Error:", error);
                progressStream.sendError(
                    error instanceof PipelineError ? error.message : "An unexpected error occurred while processing your request."
                );
            }
        })();

        return new Response(stream, {
            headers: {
                'Content-Type': 'text/event-stream',
                'Cache-Control': 'no-cache',
                'Connection': 'keep-alive',
            },
        });

    } catch (error) {
        console.error("[AskPipeline] Error:", error);
        return NextResponse.json({ error: "Failed to process request" }, { status: 500 });
    }
}
