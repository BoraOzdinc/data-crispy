/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unused-vars, @typescript-eslint/no-unsafe-call */

import { BigQuery } from "@google-cloud/bigquery";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { env } from "~/env";
import { createTRPCRouter, protectedProcedure } from "~/server/api/trpc";
import { connections, type Connection } from "~/server/db/schema";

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

const SCHEMA_CACHE_TTL = 5 * 60 * 1000;
const schemaCache = new Map<string, { schemas: TableSchema[]; timestamp: number }>();

class PipelineError extends Error {
    constructor(public message: string, public code: string, public recoverable = false) { super(message); this.name = 'PipelineError'; }
}
class ValidationError extends PipelineError { constructor(message: string) { super(message, 'VALIDATION_FAILED', false); } }
class LLMError extends PipelineError { constructor(message: string) { super(message, 'LLM_GENERATION_FAILED', true); } }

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
    // ... (no changes in this function)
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
    // ... (no changes in this function)
    const sourceDescriptions = userConnections.map(conn => `{"serviceName": "${conn.serviceName}", "schemaName": "${conn.schemaName}"}`).join('\n');
    const prompt = `You are an expert data analyst. Given a user's question and their available data connections, select the most relevant data sources. Your response MUST be a JSON array containing the "schemaName" values of ALL relevant sources.

USER QUESTION: "${userQuestion}"
AVAILABLE DATA SOURCES:
${sourceDescriptions}
INSTRUCTIONS:
1. Analyze the user's question to understand what data is needed.
2. If the question asks about "all accounts" for a specific service (e.g., "all youtube accounts"), you MUST select ALL sources where the "serviceName" matches that service.
3. Return ONLY a valid JSON array of schema names, like: ["youtube_dataset_1", "youtube_dataset_2"].
4. If no sources seem relevant, return an empty array: [].`;
    try {
        const model = genAI.getGenerativeModel({ model: "gemini-flash-latest" });
        const result = await model.generateContent(prompt);
        const responseText = result.response.text();
        const parsedSchemas = parseSchemaSelection(responseText);
        const userSchemaNames = new Set(userConnections.map(c => c.schemaName));
        return parsedSchemas.filter(schema => userSchemaNames.has(schema));
    } catch (error) {
        console.error("AI source selection failed:", error);
        throw new LLMError("The AI failed to identify the correct data sources for your question.");
    }
}

function parseSchemaSelection(rawResponse: string): string[] {
    // ... (no changes in this function)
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
    // ... (no changes in this function)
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
    // ... (no changes in this function)
    try {
        const parsed = JSON.parse(candidate);
        return Array.isArray(parsed) ? candidate : null;
    } catch {
        return null;
    }
}

async function assessDataVolume(bigquery: BigQuery, schemas: string[], projectId: string): Promise<string[]> {
    // ... (no changes in this function)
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

async function discoverAndCacheSchemas(bigquery: BigQuery, schemas: string[], projectId: string) {
    // ... (no changes in this function)
    const uncachedSchemas = schemas.filter(s => !schemaCache.has(s) || (Date.now() - schemaCache.get(s)!.timestamp) > SCHEMA_CACHE_TTL);
    if (uncachedSchemas.length > 0) {
        const schemaPromises = uncachedSchemas.map(async (schemaName) => {
            const tableSchemas = await getTableSchemas(bigquery, schemaName, projectId);
            schemaCache.set(schemaName, { schemas: tableSchemas, timestamp: Date.now() });
        });
        await Promise.all(schemaPromises);
    }
    return schemas.map(schemaName => ({ source: schemaName, schemas: schemaCache.get(schemaName)!.schemas })).filter(s => s.schemas.length > 0);
}

async function generateSQL(genAI: GoogleGenerativeAI, question: string, sourceSchemas: { source: string; schemas: TableSchema[] }[], projectId: string) {
    const sqlPromises = sourceSchemas.map(async ({ source: schemaName, schemas }) => {
        const schemaDescription = schemas.map(table => `Table: ${table.tableName}\nColumns:\n${table.columns.map(col => `  - ${col.columnName}: ${col.dataType}`).join('\n')}`).join('\n\n');

        // [MODIFIED] The prompt has been updated for smarter time filtering.
        const prompt = `You are a SQL expert. Given the following BigQuery table schemas in the dataset "${schemaName}", generate a valid BigQuery SQL query that answers the user's question.

RULES:
1.  Use proper BigQuery syntax with backticks: \`${projectId}.${schemaName}.table_name\`.
2.  Return ONLY the SQL query, with no explanations or markdown.
3.  Limit results to 1000 unless specified otherwise.
4.  For text matching, use flexible, case-insensitive comparisons like LOWER(column) LIKE LOWER('%value%').
5.  If the user asks a general performance or trend question (e.g., "how are things doing?") and does NOT specify a time period, apply a default filter for the last 7 days on a relevant date/timestamp column.
6.  CRITICAL: Do NOT apply the default 7-day filter if the user's question explicitly asks for a "total", "all-time", or "cumulative" metric (e.g., "what is the total views?"). In these cases, you should query all available data unless a time period is specified.
7.  When using relative intervals (e.g., INTERVAL ...), always express them in days. Never use MONTH, YEAR, QUARTER, or WEEK intervals.

TABLE SCHEMAS:
${schemaDescription}

USER QUESTION: ${question}

SQL QUERY:`;
        try {
            const model = genAI.getGenerativeModel({ model: "gemini-flash-latest" });
            const result = await model.generateContent(prompt);
            const responseText = result.response.text();
            const cleanSql = responseText.trim().replace(/^```sql\s*|\s*```$/g, '');
            const normalizedSql = enforceDayIntervals(cleanSql);
            const safeSql = applyDefaultDateFilter(question, normalizedSql);
            return { source: schemaName, query: safeSql, schemaName };
        } catch (error) {
            console.error(`Error generating SQL for ${schemaName}:`, error);
            return null;
        }
    });
    const results = await Promise.all(sqlPromises);
    return results.filter((q): q is { source: string; query: string; schemaName: string } => q !== null);
}

async function executeAndAggregateQueries(bigquery: BigQuery, queries: { source: string; query: string }[]) {
    // ... (no changes in this function)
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
    return { combinedData, sourceSummary, totalRows: combinedData.length, failedSources };
}

/**
 * [MODIFIED] The prompt is updated to enforce visualization.
 */
async function generateStructuredInsights(genAI: GoogleGenerativeAI, question: string, queryResults: Record<string, unknown>[], sourceNames: string, tableSchemas: TableSchema[]) {
    const sampleData = JSON.stringify(queryResults.slice(0, 20), null, 2);
    const tableContext = tableSchemas.map(t => t.tableName).join(', ');
    const domain = "marketing";

    const prompt = `You are a world-class Principal Analyst. Your mission is to transform raw data into a clear, insightful, and visually compelling narrative for a business user. Your SOLE output MUST be a single, valid JSON array of "content blocks" to answer the user's question.

CONTEXT:
- USER'S QUESTION: "${question}"
- DATA DOMAIN: "${domain}"
- DATA SUMMARY: (A sample of ${queryResults.length} total rows)
  ${sampleData}
- TABLES USED: ${tableContext}

TASK:
Construct a JSON array of content blocks to answer the question effectively.

AVAILABLE CONTENT BLOCKS (JSON Schema):
1. Text Block: { "type": "text", "content": "Markdown-enabled text." }
2. KPI Block: { "type": "kpi", "content": { "title": "Total Clicks", "value": 4520, "change": "+15%", "changeType": "positive" } }
3. Table Block: { "type": "table", "content": { "title": "Top Campaigns", "headers": ["Name", "Spend"], "rows": [["Summer Sale", 5000]] } }
4. Chart Block: { "type": "chart", "content": { "title": "Spend Over Time", "chartType": "bar", "data": { "labels": ["Jan"], "datasets": [{"label": "Spend", "data": [1200]}] } } }

CONTENT STRATEGY:
1. Direct Answer First: Start with a 'kpi' or 'text' block that directly answers the user's core question.
2. Visualize the Evidence: Follow up with a 'chart' or 'table' that provides the data to support your answer.
3. Conclude with Insight: End with a 'text' block that explains what the data means or suggests a next step.

CRITICAL RULE: You MUST use at least one \`chart\` or \`table\` block to visualize the data. Do not only return text or KPI blocks. The primary goal is to create a visual representation of the answer.`;

    try {
        const model = genAI.getGenerativeModel({
            model: "gemini-2.5-pro", // Using a more powerful model for better chart/table generation
            generationConfig: { responseMimeType: "application/json" }
        });
        const result = await model.generateContent(prompt);
        return JSON.parse(result.response.text()) as InsightBlock[];
    } catch (error) {
        console.error("Error generating or parsing structured insights:", error);
        return [{ type: 'text', content: `**Error:** The AI analysis failed. However, ${queryResults.length} rows of data were retrieved.` } satisfies TextBlock];
    }
}

/**
 * [NEW] This function converts the structured JSON from the AI into a Streamdown string.
 */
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

    // Join all parts with the Streamdown separator
    return streamdownParts.join('\n\n---\n\n');
}

// =================================================================================
// 3. PIPELINE ORCHESTRATOR
// =================================================================================

/**
 * [MODIFIED] The orchestrator now calls the conversion function and returns the `streamdown` string.
 */
async function runAskPipeline(db: any, userId: string, message: string) {
    const { allConnections, connectionsBySchema } = await getUserConnections(db, userId);

    if (!env.GOOGLE_GENERATIVE_AI_API_KEY) {
        throw new Error("GEMINI_API_KEY environment variable is not set.");
    }
    const genAI = new GoogleGenerativeAI(env.GOOGLE_GENERATIVE_AI_API_KEY);

    const requestedSchemaNames = await selectSourcesWithAI(genAI, message, allConnections);
    if (requestedSchemaNames.length === 0) {
        throw new ValidationError("Could not identify any relevant data sources for your question.");
    }

    const credentials = env.GOOGLE_CREDENTIALS ? JSON.parse(Buffer.from(env.GOOGLE_CREDENTIALS, 'base64').toString()) : undefined;
    const bigquery = new BigQuery({ projectId: env.GOOGLE_CLOUD_PROJECT_ID, credentials });

    const schemasWithData = await assessDataVolume(bigquery, requestedSchemaNames, env.GOOGLE_CLOUD_PROJECT_ID);
    if (schemasWithData.length === 0) {
        throw new ValidationError("The relevant data sources are connected but contain no data.");
    }

    const validSourceSchemas = await discoverAndCacheSchemas(bigquery, schemasWithData, env.GOOGLE_CLOUD_PROJECT_ID);
    if (validSourceSchemas.length === 0) {
        throw new ValidationError("No schema information could be found for the selected data sources.");
    }

    const sqlQueries = await generateSQL(genAI, message, validSourceSchemas, env.GOOGLE_CLOUD_PROJECT_ID);
    if (sqlQueries.length === 0) {
        throw new LLMError("The AI could not generate a valid query for your question.");
    }

    const { refined: aggregatedResults, activeSources } = refineAggregatedResults(message, await executeAndAggregateQueries(bigquery, sqlQueries), connectionsBySchema);

    const filteredSqlQueries = activeSources.size > 0
        ? sqlQueries.filter(query => activeSources.has(query.schemaName))
        : sqlQueries;

    const relevantSourceSchemas = activeSources.size > 0
        ? validSourceSchemas.filter(schema => activeSources.has(schema.source))
        : validSourceSchemas;

    const allTableSchemas = relevantSourceSchemas.flatMap(s => s.schemas);
    const sourceNamesForInsights = aggregatedResults.sourceSummary.map(s => connectionsBySchema.get(s.source)?.serviceName ?? s.source).join(', ');

    const insights = await generateStructuredInsights(genAI, message, aggregatedResults.combinedData, sourceNamesForInsights, allTableSchemas);

    // [NEW] Call the conversion function to get the Streamdown string
    const streamdownResponse = convertInsightsToStreamdown(insights);

    // ... (rest of the data assembly remains the same)
    const schemaDetails = new Map(relevantSourceSchemas.map(({ source, schemas }) => [source, schemas]));
    const relevantSchemaNames = new Set(relevantSourceSchemas.map(schema => schema.source));
    const availableSources = schemasWithData
        .filter(schemaName => relevantSchemaNames.size === 0 || relevantSchemaNames.has(schemaName))
        .map(schemaName => {
            const connection = connectionsBySchema.get(schemaName);
            const tableSchemas = schemaDetails.get(schemaName) ?? [];
            return { source: connection?.serviceName ?? schemaName, schemaName, tableCount: tableSchemas.length, hasData: true };
        });
    const primaryQuery = filteredSqlQueries[0];
    const primaryConnection = primaryQuery ? connectionsBySchema.get(primaryQuery.schemaName) : undefined;
    const primarySchemaName = primaryQuery?.schemaName ?? requestedSchemaNames[0] ?? "";
    const primarySourceName = primaryConnection?.serviceName ?? primarySchemaName;

    return {
        // [NEW] Add the streamdown string to the final response object
        streamdown: streamdownResponse,
        // The original insights object is also useful to keep
        insights,
        query: filteredSqlQueries.map(q => {
            const connection = connectionsBySchema.get(q.schemaName);
            const serviceName = connection?.serviceName ?? q.schemaName;
            return `--- Query for ${serviceName} (${q.schemaName}) ---\n${q.query}`;
        }).join('\n\n'),
        data: aggregatedResults.combinedData,
        schema: primarySchemaName,
        source: primarySourceName,
        dataVolume: aggregatedResults.totalRows,
        availableSources,
        totalSources: availableSources.length,
        sourceResults: aggregatedResults.sourceSummary.map(summary => ({
            ...summary,
            serviceName: connectionsBySchema.get(summary.source)?.serviceName ?? summary.source,
        })),
        failedSources: aggregatedResults.failedSources.map(schema => connectionsBySchema.get(schema)?.serviceName ?? schema),
    };
}


// =================================================================================
// 4. TRPC ROUTER DEFINITION
// =================================================================================

export const chatRouter = createTRPCRouter({
    ask: protectedProcedure
        .input(z.object({ message: z.string() }))
        .mutation(async ({ ctx, input }) => {
            console.log("Processing question:", input.message);
            try {
                return await runAskPipeline(ctx.db, ctx.session.user.id, input.message);
            } catch (error) {
                console.error("Pipeline error:", error);
                if (error instanceof PipelineError) {
                    throw new Error(error.message);
                }
                throw new Error("An unexpected error occurred. Our team has been notified.");
            }
        }),
});


// =================================================================================
// 5. HELPER UTILITIES
// =================================================================================

async function getTableSchemas(bigquery: BigQuery, schemaName: string, projectId: string): Promise<TableSchema[]> {
    // ... (no changes in this function)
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