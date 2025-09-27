/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unused-vars, @typescript-eslint/no-unsafe-call */

import { BigQuery } from "@google-cloud/bigquery";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { env } from "~/env";
import { createTRPCRouter, protectedProcedure } from "~/server/api/trpc";
import { connections } from "~/server/db/schema";

interface TableSchema {
    tableName: string;
    columns: Array<{
        columnName: string;
        dataType: string;
        isNullable: string;
        description?: string;
    }>;
}

// Source Intelligence System - Pre-compiled patterns for performance
const SOURCE_PATTERNS = [
    { pattern: /\bfacebook\b/i, source: 'facebook' },
    { pattern: /\bgoogle ads?\b/i, source: 'google-ads' },
    { pattern: /\blinkedin\b/i, source: 'linkedin' },
    { pattern: /\btwitter\b/i, source: 'twitter' },
    { pattern: /\binstagram\b/i, source: 'instagram' },
    { pattern: /\btiktok\b/i, source: 'tiktok' },
    { pattern: /\bsnapchat\b/i, source: 'snapchat' },
    { pattern: /\bpinterest\b/i, source: 'pinterest' },
    { pattern: /\byoutube\b/i, source: 'youtube_analytics' },
    { pattern: /\bmeta\b/i, source: 'facebook' }, // Meta = Facebook
    { pattern: /\bgoogle\b/i, source: 'google-ads' }, // Google = Google Ads
    { pattern: /\bgithub\b/i, source: 'github' }, // GitHub
] as const;

function extractDataSources(question: string, userConnections?: { serviceName: string; schemaName: string }[]): string[] {
    const detectedSources = new Set<string>();

    // First, detect sources using patterns
    for (const { pattern, source } of SOURCE_PATTERNS) {
        if (pattern.test(question)) {
            detectedSources.add(source);
        }
    }

    // Special handling for "all accounts" queries - expand to find all related sources
    const questionLower = question.toLowerCase();
    if (userConnections && (questionLower.includes('all') && questionLower.includes('account'))) {
        // If user mentions "all accounts" and we detected a platform, find all sources containing that platform
        const detectedArray = Array.from(detectedSources);
        for (const detectedSource of detectedArray) {
            // Define platform keywords that might have multiple accounts
            const platformKeywords = {
                'youtube_analytics': ['youtube'],
                'facebook': ['facebook', 'meta'],
                'google-ads': ['google', 'google-ads'],
                'linkedin': ['linkedin'],
                'twitter': ['twitter'],
                'instagram': ['instagram'],
                'tiktok': ['tiktok'],
                'snapchat': ['snapchat'],
                'pinterest': ['pinterest'],
                'github': ['github']
            };

            // Find the platform keywords for the detected source
            const keywords = platformKeywords[detectedSource as keyof typeof platformKeywords] || [detectedSource.split('_')[0]];

            // Find all user connections that match any of the platform keywords
            const matchingSources = userConnections
                .filter(conn => keywords.some(keyword => conn.serviceName.toLowerCase().includes(keyword.toLowerCase())))
                .map(conn => conn.serviceName);

            matchingSources.forEach(source => detectedSources.add(source));
        }
    }

    // Convert to array and deduplicate by schemaName if userConnections are available
    let finalSources = Array.from(detectedSources);

    if (userConnections && finalSources.length > 0) {
        // Group sources by schemaName and pick one representative serviceName per schema
        const schemaToServiceMap = new Map<string, string>();
        for (const serviceName of finalSources) {
            const connection = userConnections.find(conn => conn.serviceName === serviceName);
            if (connection) {
                const schemaName = connection.schemaName;
                // If we haven't seen this schema before, or if the current serviceName is more descriptive
                if (!schemaToServiceMap.has(schemaName) ||
                    serviceName.length > schemaToServiceMap.get(schemaName)!.length) {
                    schemaToServiceMap.set(schemaName, serviceName);
                }
            }
        }
        finalSources = Array.from(schemaToServiceMap.values());
        console.log("Deduplicated sources by schemaName in extractDataSources:", {
            original: Array.from(detectedSources),
            deduplicated: finalSources
        });
    }

    // If no sources detected, return ALL
    return finalSources.length > 0 ? finalSources : ['ALL'];
}

function validateSources(requestedSources: string[], userConnections: { serviceName: string; schemaName: string }[]): string[] {
    console.log("Requested sources:", requestedSources);
    console.log("User connections:", userConnections.map(c => ({ serviceName: c.serviceName, schemaName: c.schemaName })));

    // If ALL sources requested, return all user's available sources
    if (requestedSources.includes('ALL')) {
        const availableSources = userConnections.map(c => c.serviceName);
        console.log("Returning all available sources:", availableSources);
        return availableSources;
    }

    // Filter requested sources to only those the user has connections for
    const validatedSources = requestedSources.filter(requestedSource => {
        const hasConnection = userConnections.some(connection => {
            // Map our detected source names to the service names in the database
            const serviceNameMapping: Record<string, string> = {
                'facebook': 'facebook',
                'google-ads': 'google-ads',
                'linkedin': 'linkedin',
                'twitter': 'twitter',
                'instagram': 'instagram',
                'tiktok': 'tiktok',
                'snapchat': 'snapchat',
                'pinterest': 'pinterest',
                'github': 'github',
                'youtube': 'youtube'
            };

            const mappedServiceName = serviceNameMapping[requestedSource];
            return mappedServiceName && connection.serviceName === mappedServiceName;
        });

        if (!hasConnection) {
            console.log(`User does not have connection for source: ${requestedSource}`);
        }

        return hasConnection;
    });

    console.log("Validated sources:", validatedSources);
    return validatedSources;
}

async function assessDataVolume(validatedSources: string[], userConnections: { serviceName: string; schemaName: string }[]): Promise<{ source: string; hasData: boolean; tableCount?: number }[]> {
    console.log("Assessing data volume for sources:", validatedSources);

    const results = [];

    // Initialize BigQuery client
    const credentials = env.GOOGLE_CREDENTIALS
        ? JSON.parse(Buffer.from(env.GOOGLE_CREDENTIALS, 'base64').toString()) as Record<string, unknown>
        : undefined;

    const bigquery = new BigQuery({
        projectId: env.GOOGLE_CLOUD_PROJECT_ID,
        credentials,
    });

    for (const source of validatedSources) {
        try {
            // Find the connection for this source
            const connection = userConnections.find(c => c.serviceName === source);
            if (!connection) {
                console.log(`No connection found for source: ${source}`);
                results.push({ source, hasData: false });
                continue;
            }

            const datasetId = connection.schemaName;

            // Check if dataset has any tables by querying INFORMATION_SCHEMA
            // This is more reliable than assuming specific table names
            const volumeQuery = `
                SELECT COUNT(*) as table_count
                FROM \`${env.GOOGLE_CLOUD_PROJECT_ID}.${datasetId}.INFORMATION_SCHEMA.TABLES\`
                WHERE table_type = 'BASE TABLE'
            `;

            console.log(`Checking data volume for ${source} in dataset ${datasetId} by counting tables`);

            const [rows] = await bigquery.query({ query: volumeQuery });
            const tableCount = rows[0]?.table_count ?? 0;

            console.log(`Source ${source} has ${tableCount} tables`);

            // Consider it has data if there are more than 0 tables
            results.push({
                source,
                hasData: tableCount > 0,
                tableCount
            });

        } catch (error) {
            console.error(`Error assessing data volume for ${source}:`, error);
            // If we can't query, assume no data
            results.push({ source, hasData: false });
        }
    }

    console.log("Data volume assessment results:", results);
    return results;
}

async function discoverMultiSourceSchemas(validatedSources: string[], connectionsByService: Map<string, any>): Promise<{ source: string; schemas: TableSchema[] }[]> {
    console.log("Discovering schemas for multiple sources:", validatedSources);

    const results = [];
    const credentials = env.GOOGLE_CREDENTIALS
        ? JSON.parse(Buffer.from(env.GOOGLE_CREDENTIALS, 'base64').toString()) as Record<string, unknown>
        : undefined;

    const bigquery = new BigQuery({
        projectId: env.GOOGLE_CLOUD_PROJECT_ID,
        credentials,
    });

    // Discover schemas for all validated sources in parallel
    const schemaPromises = validatedSources.map(async (source) => {
        try {
            const connection = connectionsByService.get(source);
            if (!connection) {
                console.log(`No connection found for source: ${source}`);
                return { source, schemas: [] };
            }

            const schemaName = connection.schemaName;
            console.log(`Discovering schema for ${source} in dataset ${schemaName}`);

            const tableSchemas = await getTableSchemas(bigquery, schemaName, env.GOOGLE_CLOUD_PROJECT_ID);
            console.log(`Found ${tableSchemas.length} tables for ${source}`);

            return { source, schemas: tableSchemas };
        } catch (error) {
            console.error(`Error discovering schema for ${source}:`, error);
            return { source, schemas: [] };
        }
    });

    const schemaResults = await Promise.all(schemaPromises);
    console.log("Multi-source schema discovery complete");

    return schemaResults;
}

// Phase 3.2: Analyze question type for specialized insights
function analyzeQuestionType(question: string): string {
    const questionLower = question.toLowerCase();

    // Performance analysis questions
    if (/\b(performance|performing|how.*doing|how.*going|compare|vs|versus|better|worse|best|worst)\b/i.test(questionLower)) {
        return 'performance';
    }

    // Budget/ROI questions
    if (/\b(budget|spend|cost|roi|return|investment|profit|revenue|money|dollar|\$)\b/i.test(questionLower)) {
        return 'budget';
    }

    // Trend analysis questions
    if (/\b(trend|growth|increase|decrease|change|over time|pattern|historical|history)\b/i.test(questionLower)) {
        return 'trends';
    }

    // Anomaly/outlier questions
    if (/\b(anomaly|unusual|outlier|spike|drop|abnormal|strange|weird|unexpected)\b/i.test(questionLower)) {
        return 'anomalies';
    }

    // Commit/activity questions (GitHub specific)
    if (/\b(commit|pull request|pr|issue|repository|repo|branch|merge)\b/i.test(questionLower)) {
        return 'development';
    }

    // Campaign analysis
    if (/\b(campaign|ad|advertising|marketing|promotion)\b/i.test(questionLower)) {
        return 'campaigns';
    }

    // Default to general analysis
    return 'general';
}

// Phase 3.2: Create specialized insight prompts based on question type and domain
function createSpecializedInsightPrompt(
    question: string,
    questionType: string,
    domain: string,
    dataSummary: string,
    tableContext: string,
    resultCount: number
): string | null {

    const baseContext = `USER QUESTION: ${question}
DATA DOMAIN: ${domain}
RESULT COUNT: ${resultCount} rows
SAMPLE DATA: ${dataSummary}
TABLES USED: ${tableContext}

`;

    // Performance Analysis Template
    if (questionType === 'performance') {
        if (domain === 'marketing') {
            return baseContext + `You are a marketing performance analyst. Analyze this campaign data and provide:

PERFORMANCE ANALYSIS:
1. Top/Bottom performing campaigns by key metrics (clicks, conversions, ROI)
2. Performance trends and comparisons
3. Efficiency insights (cost per acquisition, conversion rates)

ACTIONABLE RECOMMENDATIONS:
- Which campaigns to scale up/down
- Budget reallocation suggestions
- Optimization opportunities

BUSINESS IMPACT:
- Revenue implications of current performance
- Growth opportunities identified
- Risk factors to monitor

Format as executive summary with specific metrics and clear recommendations.`;
        }

        if (domain === 'github') {
            return baseContext + `You are a development productivity analyst. Analyze this GitHub data and provide:

DEVELOPMENT PERFORMANCE:
1. Commit frequency and patterns
2. Author productivity metrics
3. Repository activity trends

PRODUCTIVITY INSIGHTS:
- Peak development periods
- Collaboration patterns
- Code quality indicators

RECOMMENDATIONS:
- Process improvements
- Resource allocation
- Development best practices

Format with specific metrics and actionable development insights.`;
        }
    }

    // Budget/ROI Analysis Template
    if (questionType === 'budget') {
        if (domain === 'marketing') {
            return baseContext + `You are a marketing ROI specialist. Analyze this spending data and provide:

BUDGET ANALYSIS:
1. Cost efficiency by campaign/channel
2. ROI and profitability metrics
3. Budget utilization patterns

OPTIMIZATION RECOMMENDATIONS:
- Budget reallocation strategy ($X from underperformers to top performers)
- Cost reduction opportunities
- Investment scaling recommendations

FINANCIAL IMPACT:
- Current ROI status
- Projected improvements
- Break-even analysis

Format with specific dollar amounts and ROI percentages.`;
        }
    }

    // Trend Analysis Template
    if (questionType === 'trends') {
        return baseContext + `You are a trend analyst. Analyze this time-series data and provide:

TREND ANALYSIS:
1. Growth/decline patterns over time
2. Seasonal or cyclical trends
3. Velocity of change (acceleration/deceleration)

KEY INSIGHTS:
- Significant trend changes and inflection points
- Correlation patterns
- Predictive indicators

BUSINESS IMPLICATIONS:
- Future projections based on trends
- Strategic timing recommendations
- Risk mitigation strategies

Format with percentage changes, time periods, and trend strength indicators.`;
    }

    // Anomaly Detection Template
    if (questionType === 'anomalies') {
        return baseContext + `You are an anomaly detection specialist. Analyze this data for unusual patterns and provide:

ANOMALY DETECTION:
1. Statistical outliers and unusual values
2. Unexpected spikes or drops
3. Abnormal patterns compared to historical norms

ROOT CAUSE ANALYSIS:
- Potential explanations for anomalies
- External factors that may have contributed
- Data quality issues identified

RECOMMENDATIONS:
- Investigation priorities
- Corrective actions needed
- Monitoring enhancements

Format with specific anomaly details, impact assessments, and investigation steps.`;
    }

    // Development Activity Template
    if (questionType === 'development') {
        return baseContext + `You are a software development analyst. Analyze this GitHub activity and provide:

DEVELOPMENT METRICS:
1. Commit frequency and distribution
2. Author contribution patterns
3. Repository health indicators

PRODUCTIVITY ANALYSIS:
- Development velocity trends
- Collaboration effectiveness
- Code quality signals

RECOMMENDATIONS:
- Process improvements
- Team optimization
- Technical debt considerations

Format with development KPIs and actionable engineering insights.`;
    }

    // Campaign Analysis Template
    if (questionType === 'campaigns') {
        return baseContext + `You are a campaign strategist. Analyze this marketing campaign data and provide:

CAMPAIGN PERFORMANCE:
1. Campaign effectiveness by objectives
2. Channel performance comparison
3. Audience response patterns

STRATEGIC INSIGHTS:
- Winning campaign characteristics
- Optimization opportunities
- Competitive advantages

RECOMMENDATIONS:
- Campaign scaling strategy
- Creative optimization
- Targeting improvements

Format with campaign metrics, success factors, and strategic recommendations.`;
    }

    // Return null for general questions to use the default prompt
    return null;
}

async function generateBusinessInsights(
    userQuestion: string,
    queryResults: Record<string, unknown>[],
    source: string,
    tableSchemas: TableSchema[]
): Promise<string> {
    console.log("Generating business insights for", queryResults.length, "rows from", source);

    // Phase 3.2: Analyze question type and apply specialized templates
    const questionType = analyzeQuestionType(userQuestion);
    const primarySource = source.split(', ')[0] ?? source; // Use first source or fallback to full source string
    const domain = getDomainForSource(primarySource);

    // For Phase 3, we would use Gemini 2.5 Pro for business analysis
    // For now, we'll use the existing Gemini model but with a business-focused prompt

    const genAI = new GoogleGenerativeAI(process.env.GOOGLE_AI_API_KEY!);
    const model = genAI.getGenerativeModel({ model: "gemini-flash-lite-latest" }); // TODO: Upgrade to gemini-2.5-pro-latest

    // Sample the data (first 10 rows) to avoid token limits
    const sampleData = queryResults.slice(0, 10);
    const dataSummary = JSON.stringify(sampleData, null, 2);

    // Get table context
    const tableContext = tableSchemas.map(table =>
        `Table: ${table.tableName} (${table.columns.length} columns)`
    ).join(', ');

    // Phase 3.2: Create specialized prompt based on question type and domain
    const specializedPrompt = createSpecializedInsightPrompt(
        userQuestion,
        questionType,
        domain,
        dataSummary,
        tableContext,
        queryResults.length
    );

    const prompt = `You are a data analyst. Answer the user's question directly and concisely using the provided data.

USER QUESTION: ${userQuestion}

DATA SUMMARY: ${dataSummary}
SOURCE: ${source}
TABLES: ${tableContext}
TOTAL ROWS: ${queryResults.length}

INSTRUCTIONS:
- Answer the question directly and concisely
- Use the data to support your answer
- Keep the response focused and relevant
- If the question asks for a list, provide a clear list
- If the question asks for analysis, provide brief analysis
- Avoid unnecessary business jargon or extensive recommendations unless specifically asked
- Be factual and data-driven

ANSWER:`;

    try {
        const result = await model.generateContent(prompt);
        const response = result.response;
        const insights = response.text().trim();

        console.log("Generated business insights");
        return insights;
    } catch (error) {
        console.error("Error generating business insights:", error);
        return "Unable to generate business insights at this time.";
    }
}

// Phase 2.2: Query Orchestrator - Execute queries across multiple sources
async function executeMultiSourceQueries(
    sqlQueries: { source: string; query: string; schemaName: string }[],
    bigquery: BigQuery
): Promise<{ source: string; data: Record<string, unknown>[]; error?: string }[]> {
    console.log("Executing multi-source queries for", sqlQueries.length, "sources");

    // Execute all queries in parallel with caching (Phase 4.3)
    const queryPromises = sqlQueries.map(async ({ source, query, schemaName }) => {
        try {
            console.log(`Executing query for ${source}:`, query.substring(0, 100) + "...");

            const data = await executeQueryWithCache(query, source, bigquery);

            console.log(`Query successful for ${source}: ${data.length} rows returned`);
            return { source, data };

        } catch (error) {
            const errorMessage = error instanceof Error ? error.message : 'Unknown error';
            console.error(`Query failed for ${source}:`, errorMessage);
            return { source, data: [], error: errorMessage };
        }
    });

    const results = await Promise.all(queryPromises);
    console.log("Multi-source query execution complete");

    return results;
}

// Function to aggregate results from multiple sources
function aggregateMultiSourceResults(
    queryResults: { source: string; data: Record<string, unknown>[]; error?: string }[]
): {
    combinedData: Record<string, unknown>[];
    sourceSummary: { source: string; rowCount: number; hasError: boolean; error?: string }[];
    totalRows: number;
    failedSources: string[];
} {
    console.log("Aggregating results from", queryResults.length, "sources");

    const combinedData: Record<string, unknown>[] = [];
    const sourceSummary: { source: string; rowCount: number; hasError: boolean; error?: string }[] = [];
    const failedSources: string[] = [];

    for (const result of queryResults) {
        const { source, data, error } = result;

        if (error) {
            sourceSummary.push({ source, rowCount: 0, hasError: true, error });
            failedSources.push(source);
            continue;
        }

        // Phase 2.3: Standardize column names across sources
        const standardizedData = data.map(row => standardizeColumns(row, source));

        // Add source identifier to each row for tracking
        const dataWithSource = standardizedData.map(row => ({ ...row, _source: source }));

        combinedData.push(...dataWithSource);
        sourceSummary.push({ source, rowCount: data.length, hasError: false });
    }

    console.log(`Aggregated ${combinedData.length} total rows from ${queryResults.length - failedSources.length} successful sources`);

    return {
        combinedData,
        sourceSummary,
        totalRows: combinedData.length,
        failedSources
    };
}

// Phase 2.3: Data Aggregation Layer - Standardize columns across sources
function standardizeColumns(row: Record<string, unknown>, source: string): Record<string, unknown> {
    const standardized = { ...row };

    // Define column mappings for different sources and domains
    const columnMappings = {
        // Marketing domain
        'marketing': {
            'date': ['date', 'day', 'created_at', 'updated_at', 'timestamp'],
            'impressions': ['impressions', 'imps', 'views'],
            'clicks': ['clicks', 'click_count'],
            'spend': ['spend', 'cost', 'amount', 'budget'],
            'conversions': ['conversions', 'purchases', 'orders'],
            'campaign': ['campaign_name', 'campaign', 'name'],
            'platform': ['platform', 'source', 'channel']
        },
        // GitHub domain
        'github': {
            'date': ['author_date', 'created_at', 'updated_at', 'committed_date'],
            'author': ['author_name', 'author', 'user'],
            'repository': ['repo_name', 'repository', 'repo'],
            'commits': ['commit_count', 'count'],
            'message': ['message', 'title', 'description']
        },
        // General mappings
        'general': {
            'id': ['id', 'identifier', 'key'],
            'name': ['name', 'title', 'label'],
            'count': ['count', 'total', 'quantity', 'amount'],
            'value': ['value', 'metric', 'measurement']
        }
    } as const;

    // Determine domain based on source
    const domain = getDomainForSource(source);

    // Apply column standardization
    const domainMappings = columnMappings[domain as keyof typeof columnMappings];
    if (domainMappings) {
        for (const [standardName, possibleNames] of Object.entries(domainMappings)) {
            for (const possibleName of possibleNames) {
                if (standardized[possibleName] !== undefined && standardized[standardName] === undefined) {
                    standardized[standardName] = standardized[possibleName];
                    // Keep original column too for reference
                    standardized[`${standardName}_original`] = standardized[possibleName];
                    break;
                }
            }
        }
    }

    // Apply general mappings as fallback
    for (const [standardName, possibleNames] of Object.entries(columnMappings.general)) {
        for (const possibleName of possibleNames) {
            if (standardized[possibleName] !== undefined && standardized[standardName] === undefined) {
                standardized[standardName] = standardized[possibleName];
                break;
            }
        }
    }

    return standardized;
}

// Helper function to determine domain for a source
function getDomainForSource(source: string): string {
    const domainMapping: Record<string, string> = {
        'facebook': 'marketing',
        'google-ads': 'marketing',
        'linkedin': 'marketing',
        'twitter': 'marketing',
        'instagram': 'marketing',
        'tiktok': 'marketing',
        'snapchat': 'marketing',
        'pinterest': 'marketing',
        'youtube': 'marketing',
        'github': 'github',
        // Add more mappings as needed
    };

    return domainMapping[source] ?? 'general';
}

// Phase 2.3: Apply default time filtering to queries
function applyDefaultTimeFilter(question: string, sqlQuery: string, source: string): string {
    // Check if question already mentions time periods
    const timeIndicators = /\b(last|past|this|previous|recent|today|yesterday|week|month|quarter|year|day|hour)\b/i;
    const datePatterns = /\b(\d{4}-\d{2}-\d{2}|\d{2}\/\d{2}\/\d{4}|\d{2}-\d{2}-\d{4})\b/g;

    if (timeIndicators.test(question) || datePatterns.test(question)) {
        // Question already has time specification, use original query
        return sqlQuery;
    }

    // Apply default 1-week filter based on source
    const timeColumn = getTimeColumnForSource(source);

    if (timeColumn && sqlQuery.toUpperCase().includes('WHERE')) {
        // Add time filter to existing WHERE clause
        return sqlQuery.replace(
            /(\bWHERE\b)/i,
            `$1 ${timeColumn} >= TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 7 DAY) AND`
        );
    } else if (timeColumn) {
        // Add WHERE clause if none exists
        return sqlQuery.replace(
            /(\bFROM\b)/i,
            `$1\nWHERE ${timeColumn} >= TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 7 DAY)`
        );
    }

    // No time column found, return original query
    return sqlQuery;
}

// Helper function to parse time intervals from questions
function parseTimeInterval(question: string): string | null {
    const questionLower = question.toLowerCase();

    // Match patterns like "last X unit", "past X unit", "previous X unit"
    const timePattern = /\b(last|past|previous)\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+(second|minute|hour|day|week|month|quarter|year)s?\b/i;
    const match = timePattern.exec(questionLower);

    if (match) {
        const quantity = match[2];
        const unit = match[3];

        if (!quantity || !unit) return null;

        // Convert word numbers to digits
        const numberMap: Record<string, number> = {
            'one': 1, 'two': 2, 'three': 3, 'four': 4, 'five': 5,
            'six': 6, 'seven': 7, 'eight': 8, 'nine': 9, 'ten': 10,
            'eleven': 11, 'twelve': 12
        };

        const num = numberMap[quantity.toLowerCase()] ?? parseInt(quantity);

        // Convert months/years to days for BigQuery compatibility
        let dayEquivalent: number;
        switch (unit.toLowerCase()) {
            case 'month':
                dayEquivalent = num * 30; // Approximate months as 30 days
                break;
            case 'quarter':
                dayEquivalent = num * 90; // Quarter = 3 months
                break;
            case 'year':
                dayEquivalent = num * 365; // Approximate years as 365 days
                break;
            case 'week':
                dayEquivalent = num * 7;
                break;
            default:
                dayEquivalent = num; // For day, hour, minute, second - use as is
        }

        return `INTERVAL ${dayEquivalent} DAY`;
    }

    // Handle "this X" patterns
    const thisPattern = /\bthis\s+(second|minute|hour|day|week|month|quarter|year)\b/i;
    const thisMatch = thisPattern.exec(questionLower);
    if (thisMatch?.[1]) {
        const unit = thisMatch[1].toUpperCase();
        // "this month" means current month, so we might not need a filter or need different logic
        return null; // Let the AI handle "this" periods differently
    }

    return null;
}

// Helper function to get appropriate time column for a source
function getTimeColumnForSource(source: string): string | null {
    const timeColumnMapping: Record<string, string[]> = {
        'facebook': ['created_at', 'updated_at', 'date'],
        'google-ads': ['date', 'created_at', 'updated_at'],
        'linkedin': ['created_at', 'updated_at', 'date'],
        'github': ['author_date', 'created_at', 'updated_at', 'committed_date'],
        'twitter': ['created_at', 'updated_at'],
        'instagram': ['created_at', 'updated_at'],
        'tiktok': ['created_at', 'updated_at'],
        'snapchat': ['created_at', 'updated_at'],
        'pinterest': ['created_at', 'updated_at'],
        'youtube': ['created_at', 'updated_at']
    };

    return timeColumnMapping[source]?.[0] ?? null;
}

// Phase 4.2: Enhanced Error Handling - Comprehensive error types and recovery
class PipelineError extends Error {
    constructor(
        message: string,
        public code: string,
        public recoverable = false,
        public partialResults?: any
    ) {
        super(message);
        this.name = 'PipelineError';
    }
}

class SourceError extends PipelineError {
    constructor(source: string, originalError: Error, recoverable = true) {
        super(
            `Failed to query source '${source}': ${originalError.message}`,
            'SOURCE_QUERY_FAILED',
            recoverable,
            { source, error: originalError.message }
        );
    }
}

class ValidationError extends PipelineError {
    constructor(message: string, details?: any) {
        super(message, 'VALIDATION_FAILED', false, details);
    }
}

class AggregationError extends PipelineError {
    constructor(message: string, partialData?: any) {
        super(message, 'AGGREGATION_FAILED', true, partialData);
    }
}

class LLMError extends PipelineError {
    constructor(message: string, recoverable = true) {
        super(message, 'LLM_GENERATION_FAILED', recoverable);
    }
}

// Phase 4.2: Retry utility with exponential backoff
async function withRetry<T>(
    operation: () => Promise<T>,
    maxRetries = 3,
    baseDelay = 1000
): Promise<T> {
    let lastError: Error;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
        try {
            return await operation();
        } catch (error) {
            lastError = error as Error;

            if (attempt === maxRetries) {
                break;
            }

            // Don't retry non-recoverable errors
            if (error instanceof PipelineError && !error.recoverable) {
                throw error;
            }

            // Exponential backoff with jitter
            const delay = baseDelay * Math.pow(2, attempt) + Math.random() * 1000;
            console.log(`Operation failed (attempt ${attempt + 1}/${maxRetries + 1}), retrying in ${Math.round(delay)}ms:`, error);
            await new Promise(resolve => setTimeout(resolve, delay));
        }
    }

    throw lastError!;
}

// Phase 4.2: Enhanced source validation with dynamic matching (no hardcoded mappings)
async function validateSourcesWithRetry(
    requestedSources: string[],
    userConnections: { serviceName: string; schemaName: string }[]
): Promise<{ valid: string[]; invalid: string[]; errors: string[]; suggestions?: string[] }> {
    const valid: string[] = [];
    const invalid: string[] = [];
    const errors: string[] = [];
    const suggestions: string[] = [];

    // If ALL sources requested, return all user's available sources
    if (requestedSources.includes('ALL')) {
        const availableSources = userConnections.map(c => c.serviceName);
        console.log("Returning all available sources:", availableSources);
        return { valid: availableSources, invalid: [], errors: [] };
    }

    // Get available service names for fuzzy matching
    const availableServiceNames = userConnections.map(c => c.serviceName);
    console.log("Available service names:", availableServiceNames);

    // Validate each requested source with intelligent matching
    for (const requestedSource of requestedSources) {
        try {
            // First, try exact match
            let matchedServiceName = availableServiceNames.find(name => name === requestedSource);

            // If no exact match, try fuzzy matching
            if (!matchedServiceName) {
                // Try partial matches (contains)
                const partialMatches = availableServiceNames.filter(name =>
                    name.toLowerCase().includes(requestedSource.toLowerCase()) ||
                    requestedSource.toLowerCase().includes(name.toLowerCase())
                );

                if (partialMatches.length === 1) {
                    matchedServiceName = partialMatches[0];
                    console.log(`Fuzzy matched "${requestedSource}" to "${matchedServiceName}"`);
                } else if (partialMatches.length > 1) {
                    // Multiple matches, suggest all of them
                    suggestions.push(...partialMatches);
                    errors.push(`"${requestedSource}" matches multiple sources: ${partialMatches.join(', ')}`);
                    invalid.push(requestedSource);
                    continue;
                }
            }

            if (matchedServiceName) {
                valid.push(matchedServiceName); // Use the actual service name from database
            } else {
                invalid.push(requestedSource);
                errors.push(`No connection found for source: ${requestedSource}`);

                // Suggest similar available sources
                const baseRequested = requestedSource.toLowerCase().split('_')[0] ?? requestedSource.toLowerCase();
                const similarSuggestions = availableServiceNames.filter(name => {
                    const baseName = name.toLowerCase().split('_')[0] ?? name.toLowerCase();
                    return baseName.includes(baseRequested) || baseRequested.includes(baseName);
                });
                if (similarSuggestions.length > 0) {
                    suggestions.push(...similarSuggestions);
                }
            }
        } catch (error) {
            invalid.push(requestedSource);
            errors.push(`Error validating source ${requestedSource}: ${(error as Error).message}`);
        }
    }

    console.log("Source validation results:", { valid, invalid, errors, suggestions: [...new Set(suggestions)] });
    return { valid, invalid, errors, suggestions: [...new Set(suggestions)] };
}

// Phase 4.2: Enhanced data volume assessment with error recovery
async function assessDataVolumeWithRetry(
    validatedSources: string[],
    userConnections: { serviceName: string; schemaName: string }[]
): Promise<{ successful: { source: string; hasData: boolean; tableCount: number }[]; failed: { source: string; error: string }[] }> {
    console.log("Assessing data volume for sources:", validatedSources);

    const successful: { source: string; hasData: boolean; tableCount: number }[] = [];
    const failed: { source: string; error: string }[] = [];

    // Initialize BigQuery client
    const credentials = env.GOOGLE_CREDENTIALS
        ? JSON.parse(Buffer.from(env.GOOGLE_CREDENTIALS, 'base64').toString()) as Record<string, unknown>
        : undefined;

    const bigquery = new BigQuery({
        projectId: env.GOOGLE_CLOUD_PROJECT_ID,
        credentials,
    });

    // Process sources in parallel with individual error handling
    const assessmentPromises = validatedSources.map(async (source) => {
        try {
            return await withRetry(async () => {
                const connection = userConnections.find(c => c.serviceName === source);
                if (!connection) {
                    throw new Error(`No connection found for source: ${source}`);
                }

                const datasetId = connection.schemaName;

                const volumeQuery = `
          SELECT COUNT(*) as table_count
          FROM \`${env.GOOGLE_CLOUD_PROJECT_ID}.${datasetId}.INFORMATION_SCHEMA.TABLES\`
          WHERE table_type = 'BASE TABLE'
        `;

                console.log(`Checking data volume for ${source} in dataset ${datasetId}`);

                const [rows] = await bigquery.query({ query: volumeQuery });
                const tableCount = rows[0]?.table_count ?? 0;

                console.log(`Source ${source} has ${tableCount} tables`);

                return {
                    source,
                    hasData: tableCount > 0,
                    tableCount
                };
            }, 2); // 2 retries for data volume checks
        } catch (error) {
            console.error(`Failed to assess data volume for ${source}:`, error);
            return {
                source,
                hasData: false,
                tableCount: 0,
                error: (error as Error).message
            };
        }
    });

    const results = await Promise.all(assessmentPromises);

    // Separate successful and failed results
    for (const result of results) {
        if ('error' in result) {
            failed.push({ source: result.source, error: result.error });
        } else {
            successful.push(result);
        }
    }

    console.log("Data volume assessment completed:", { successful: successful.length, failed: failed.length });
    return { successful, failed };
}

// Phase 4.2: Fallback insights generation when LLM fails
function generateFallbackInsights(
    aggregatedResults: {
        combinedData: Record<string, unknown>[];
        sourceSummary: { source: string; rowCount: number; hasError: boolean; error?: string }[];
        totalRows: number;
        failedSources: string[];
    },
    originalQuestion: string
): string {
    const successfulSources = aggregatedResults.sourceSummary.filter(s => !s.hasError);
    const totalRows = aggregatedResults.totalRows;

    let insights = `**Data Retrieved**: ${totalRows} records from ${successfulSources.length} source${successfulSources.length > 1 ? 's' : ''}`;

    if (aggregatedResults.failedSources.length > 0) {
        insights += `\n**Note**: ${aggregatedResults.failedSources.length} source${aggregatedResults.failedSources.length > 1 ? 's' : ''} failed to load`;
    }

    insights += `\n\n**Question**: ${originalQuestion}`;
    insights += `\n\nThe AI analysis is temporarily unavailable, but your data is ready for analysis. Please try again in a few moments.`;

    return insights;
}

// Phase 4.3: Performance Optimization - Schema Caching
const schemaCache = new Map<string, { schemas: TableSchema[]; timestamp: number; ttl: number }>();
const SCHEMA_CACHE_TTL = 5 * 60 * 1000; // 5 minutes

// Phase 4.3: Optimized schema discovery with caching
async function discoverMultiSourceSchemasCached(
    sources: string[],
    connectionsByService: Map<string, any>
): Promise<{ source: string; schemas: TableSchema[] }[]> {
    const results: { source: string; schemas: TableSchema[] }[] = [];
    const uncachedSources: string[] = [];

    // Check cache first
    for (const source of sources) {
        const cacheKey = `schema_${source}`;
        const cached = schemaCache.get(cacheKey);

        if (cached && (Date.now() - cached.timestamp) < cached.ttl) {
            console.log(`Using cached schema for ${source} (${cached.schemas.length} tables)`);
            results.push({ source, schemas: cached.schemas });
        } else {
            uncachedSources.push(source);
        }
    }

    // Fetch uncached schemas
    if (uncachedSources.length > 0) {
        console.log(`Fetching fresh schemas for: ${uncachedSources.join(', ')}`);
        const freshResults = await discoverMultiSourceSchemas(uncachedSources, connectionsByService);

        // Cache the results
        for (const result of freshResults) {
            const cacheKey = `schema_${result.source}`;
            schemaCache.set(cacheKey, {
                schemas: result.schemas,
                timestamp: Date.now(),
                ttl: SCHEMA_CACHE_TTL
            });
        }

        results.push(...freshResults);
    }

    return results;
}

// Phase 4.3: Query Result Caching
const queryResultCache = new Map<string, { result: any; timestamp: number; ttl: number }>();
const QUERY_CACHE_TTL = 10 * 60 * 1000; // 10 minutes for query results

// Phase 4.3: Generate cache key for query results
function generateQueryCacheKey(sqlQuery: string, source: string): string {
    // Simple hash for cache key (in production, use a proper crypto library)
    let hash = 0;
    const str = `${source}:${sqlQuery}`;
    for (let i = 0; i < str.length; i++) {
        const char = str.charCodeAt(i);
        hash = ((hash << 5) - hash) + char;
        hash = hash & hash; // Convert to 32-bit integer
    }
    return `query_${Math.abs(hash)}`;
}

// Phase 4.3: Cached query execution
async function executeQueryWithCache(
    sqlQuery: string,
    source: string,
    bigquery: BigQuery
): Promise<Record<string, unknown>[]> {
    const cacheKey = generateQueryCacheKey(sqlQuery, source);
    const cached = queryResultCache.get(cacheKey);

    if (cached && (Date.now() - cached.timestamp) < cached.ttl) {
        console.log(`Using cached query result for ${source} (${cached.result.length} rows)`);
        return cached.result as Record<string, unknown>[];
    }

    // Execute fresh query
    console.log(`Executing fresh query for ${source}`);
    const [rows] = await bigquery.query({ query: sqlQuery });

    // Cache the result
    queryResultCache.set(cacheKey, {
        result: rows as Record<string, unknown>[],
        timestamp: Date.now(),
        ttl: QUERY_CACHE_TTL
    });

    return rows as Record<string, unknown>[];
}

// Phase 4.2: User-friendly error message generation
function generateUserFriendlyErrorMessage(error: PipelineError): string {
    switch (error.constructor) {
        case ValidationError:
            return `❌ Validation Error: ${error.message}\n\n${error.partialResults ? `Details: ${JSON.stringify(error.partialResults, null, 2)}` : ''}`;

        case SourceError:
            if (error.code === 'SOURCE_QUERY_FAILED' && error.partialResults?.source === 'multiple') {
                return `⚠️ Data Source Issues: ${error.message}\n\nSome of your data sources encountered problems. The system attempted to continue with available data.`;
            } else {
                return `⚠️ Data Source Error: ${error.message}\n\n${error.recoverable ? 'The system will retry or continue with other sources.' : 'This source is temporarily unavailable.'}`;
            }

        case LLMError:
            return `🤖 AI Processing Error: ${error.message}\n\n${error.recoverable ? 'The system will retry the AI analysis.' : 'AI analysis is temporarily unavailable. Basic data retrieval succeeded.'}`;

        case AggregationError:
            return `📊 Data Processing Error: ${error.message}\n\nThe system retrieved data successfully but encountered issues combining results from multiple sources. Partial results may be available.`;

        default:
            return `❌ System Error: ${error.message}\n\nAn unexpected error occurred. Please try again or contact support if the issue persists.`;
    }
}

// Function to get table schemas for a user
async function getTableSchemas(bigquery: BigQuery, schemaName: string, projectId: string): Promise<TableSchema[]> {
    try {
        // First, try to get just table names to see if the dataset exists
        const tableQuery = `
        SELECT table_name
        FROM ${projectId}.${schemaName}.INFORMATION_SCHEMA.TABLES
        LIMIT 20
      `;

        console.log("Executing table query:", tableQuery);
        const [tableRows] = await bigquery.query({ query: tableQuery });
        console.log("Found tables:", (tableRows as any[]).length);

        if ((tableRows as any[]).length === 0) {
            return [];
        }

        // If we have tables, try to get column details
        const columnQuery = `
        SELECT
          table_name,
          column_name,
          data_type,
          is_nullable
        FROM ${projectId}.${schemaName}.INFORMATION_SCHEMA.COLUMNS
        WHERE table_name IS NOT NULL
        ORDER BY table_name, column_name
      `;

        console.log("Executing column query:", columnQuery);
        const [columnRows] = await bigquery.query({ query: columnQuery });

        // Group by table name
        const tableMap = new Map<string, TableSchema>();

        for (const row of columnRows as any[]) {
            const tableName = row.table_name;
            if (!tableMap.has(tableName)) {
                tableMap.set(tableName, {
                    tableName,
                    columns: []
                });
            }

            const table = tableMap.get(tableName)!;
            table.columns.push({
                columnName: row.column_name,
                dataType: row.data_type,
                isNullable: row.is_nullable,
                description: undefined
            });
        }

        return Array.from(tableMap.values());
    } catch (error) {
        console.error("Error getting table schemas:", error);
        // Return empty array if we can't get schema info
        return [];
    }
}

// Function to generate SQL using Gemini
async function generateSQLWithGemini(
    userQuestion: string,
    multiSourceSchemas: { source: string; schemas: TableSchema[] }[],
    connectionsByService: Map<string, any>,
    projectId: string
): Promise<{ source: string; query: string; schemaName: string }[]> {
    console.log("Generating SQL for", multiSourceSchemas.length, "sources");

    const genAI = new GoogleGenerativeAI(process.env.GOOGLE_AI_API_KEY!);
    const model = genAI.getGenerativeModel({ model: "gemini-flash-lite-latest" });

    // For now, generate one query per source (Phase 2.2 implementation)
    // TODO: Phase 2.3 will implement cross-dataset joins in single queries
    const sqlPromises = multiSourceSchemas.map(async ({ source, schemas }) => {
        const connection = connectionsByService.get(source);
        if (!connection) {
            console.error(`No connection found for source: ${source}`);
            return null;
        }

        const schemaName = connection.schemaName;

        const schemaDescription = schemas.length > 0
            ? schemas.map(table => {
                if (table.columns.length > 0) {
                    const columns = table.columns.map(col =>
                        `  - ${col.columnName}: ${col.dataType}${col.isNullable === 'YES' ? ' (nullable)' : ''}${col.description ? ` - ${col.description}` : ''}`
                    ).join('\n');
                    return `Table: ${table.tableName}\nColumns:\n${columns}`;
                } else {
                    return `Table: ${table.tableName}\nColumns: (schema details not available)`;
                }
            }).join('\n\n')
            : `Dataset: ${schemaName}\n(No detailed schema information available - will provide basic table listing)`;

        const parsedTimeInterval = parseTimeInterval(userQuestion);

        const prompt = `You are a SQL expert. Given the following BigQuery table schemas in the dataset "${schemaName}", generate a valid BigQuery SQL query that answers the user's question.

IMPORTANT RULES:
1. Only query tables that exist in the provided schemas
2. Use proper BigQuery syntax with backticks for table references in the format \`${projectId}.${schemaName}.table_name\`
3. Return ONLY the SQL query, no explanations or markdown
4. Do not use any SQL that could modify data (no INSERT, UPDATE, DELETE, CREATE, DROP, etc.)
5. Limit results to a reasonable number (use LIMIT 1000 unless specifically asked for more)
6. Use appropriate JOINs when needed
7. Handle NULL values appropriately
8. For time-based queries, use correct BigQuery INTERVAL syntax:
   - For MONTH/YEAR intervals with TIMESTAMP columns, convert to DAYS: "last month" = INTERVAL 30 DAY, "last 3 months" = INTERVAL 90 DAY
   - For DAY/HOUR/MINUTE intervals, use directly: "last week" = INTERVAL 7 DAY, "last hour" = INTERVAL 1 HOUR
   - Use TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL X UNIT) for timestamp columns
   - Use DATE_SUB(CURRENT_DATE(), INTERVAL X UNIT) for date columns
   - Examples:
     * "last month" → TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 30 DAY)
     * "last 3 months" → TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 90 DAY)
     * "last week" → TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 7 DAY)
     * "last year" → TIMESTAMP_SUB(CURRENT_TIMESTAMP(), INTERVAL 365 DAY)
9. For text/name matching, use flexible case-insensitive comparisons:
   - Use LOWER(column) LIKE LOWER('%value%') for partial name matches
   - This finds names like "Bora", "BoraOzdinc", "Ozdinc Bora", etc.
   - For multi-word names, consider splitting and searching for individual components
   - Example: LOWER(author_name) LIKE LOWER('%Bora%') instead of author_name = 'Bora'
   - This is especially important for names, usernames, and text fields where variations exist
   ${parsedTimeInterval ? `TIME INTERVAL DETECTED: The question contains time filtering - ensure you use DAYS for MONTH/YEAR intervals with TIMESTAMP columns.` : ''}

TABLE SCHEMAS:
${schemaDescription}

USER QUESTION: ${userQuestion}

SQL QUERY:`;

        try {
            const result = await model.generateContent(prompt);
            const response = result.response;
            const sql = response.text().trim();

            // Remove any markdown formatting if present
            const cleanSql = sql.replace(/^```sql\s*|\s*```$/g, '');

            // Phase 2.3: Apply default time filtering if no time specified in question
            const timeFilteredSql = applyDefaultTimeFilter(userQuestion, cleanSql, source);

            console.log(`Generated SQL for ${source}:`, timeFilteredSql.substring(0, 100) + "...");
            return { source, query: timeFilteredSql, schemaName };

        } catch (error) {
            console.error(`Error generating SQL for ${source}:`, error);
            return null;
        }
    });

    const sqlResults = await Promise.all(sqlPromises);
    const validQueries = sqlResults.filter((result): result is { source: string; query: string; schemaName: string } => result !== null);

    console.log(`Generated ${validQueries.length} valid SQL queries out of ${multiSourceSchemas.length} sources`);
    return validQueries;
}

// Function to validate SQL query for safety
function validateSQLQuery(sql: string, allowedTables: string[]): boolean {
    console.log("Validating SQL:", sql);
    console.log("Allowed tables:", allowedTables);

    // Check for dangerous operations
    const dangerousPatterns = [
        /\b(insert|update|delete|create|drop|alter|truncate|merge)\b/i,
        /\b(exec|execute|eval|system)\b/i,
        /;\s*(insert|update|delete|create|drop|alter|truncate|merge)/i,
        /--\s*(drop|delete|truncate)/i,
        /\/\*.*?(drop|delete|truncate).*?\*\//i
    ];

    for (const pattern of dangerousPatterns) {
        if (pattern.test(sql)) {
            console.log("Dangerous pattern detected:", pattern);
            return false;
        }
    }

    // Check that only allowed tables are referenced
    const tablePattern = /\bfrom\s+`[^`]*\.([^.`]+)\.`([^`]+)`/gi;
    const referencedTables = new Set<string>();
    let match;

    console.log("Checking table references with pattern:", tablePattern);
    while ((match = tablePattern.exec(sql)) !== null) {
        const tableName = match[2];
        console.log("Found table reference:", tableName, "from match:", match);
        if (tableName) {
            referencedTables.add(tableName);
        }
    }

    // Also check for unqualified table references (should be in backticks)
    // Extract just the table name from fully qualified references like `project.dataset.table`
    const unqualifiedPattern = /\bfrom\s+`[^`]*\.([^`]+)`/gi;
    console.log("Checking unqualified table references with pattern:", unqualifiedPattern);
    while ((match = unqualifiedPattern.exec(sql)) !== null) {
        const tableName = match[1];
        console.log("Found unqualified table reference:", tableName, "from match:", match);
        if (tableName) {
            referencedTables.add(tableName);
        }
    }

    console.log("Referenced tables:", Array.from(referencedTables));

    for (const table of referencedTables) {
        if (!allowedTables.includes(table)) {
            console.log("Table not allowed:", table);
            return false;
        }
    }

    console.log("SQL validation passed");
    return true;
}

// Phase 5.1: AI-Powered Source Intelligence - Uses Gemini to intelligently select sources from user connections
async function selectSourcesWithAI(
    userQuestion: string,
    userConnections: { serviceName: string; schemaName: string }[]
): Promise<string[]> { // Returns an array of schemaNames
    console.log("Using AI to select sources for question:", userQuestion);
    console.log("Available connections:", userConnections.map(c => `${c.serviceName} (${c.schemaName})`));

    const genAI = new GoogleGenerativeAI(process.env.GOOGLE_AI_API_KEY!);
    const model = genAI.getGenerativeModel({ model: "gemini-flash-lite-latest" });

    // Create a comprehensive list of available sources with their unique schemaName
    const sourceDescriptions = userConnections.map(conn => {
        // Provide both the serviceName for context and the schemaName as the unique ID
        return `{"serviceName": "${conn.serviceName}", "schemaName": "${conn.schemaName}"}`;
    }).join('\n');

    const prompt = `You are an expert data analyst. Given a user's question and their available data connections, select the most relevant data sources to answer their question.

USER QUESTION: "${userQuestion}"

AVAILABLE DATA SOURCES (as JSON objects):
${sourceDescriptions}

INSTRUCTIONS:
1. Analyze the user's question to understand what data is needed.
2. Review the list of available data sources. Each source has a "serviceName" (the type of service, e.g., 'youtube_analytics') and a unique "schemaName" (the specific dataset ID).
3. If the question mentions "all youtube accounts", you MUST select ALL sources where the "serviceName" is 'youtube_analytics'.
4. Your response MUST be a JSON array containing the "schemaName" values of ALL relevant sources.
5. Return ONLY the JSON array of schema names, like: ["youtube_dataset_1", "youtube_dataset_2"]
6. If no sources seem relevant, return an empty array: []

RESPONSE FORMAT:
Return only the JSON array of schema names. Do not include explanations or markdown.`;

    try {
        const result = await model.generateContent(prompt);
        const response = result.response;
        const aiResponse = response.text().trim();

        console.log("AI source selection response (expecting schemaNames):", aiResponse);

        // Parse the JSON response which should be an array of schemaNames
        const selectedSchemas = JSON.parse(aiResponse) as string[];

        // Validate that the schemas selected by the AI actually exist in the user's connections
        const userSchemaNames = new Set(userConnections.map(c => c.schemaName));
        const validSchemas = selectedSchemas.filter(schema => userSchemaNames.has(schema));

        if (validSchemas.length !== selectedSchemas.length) {
            console.warn("AI selected some invalid schemas, which have been filtered out:", {
                selected: selectedSchemas,
                valid: validSchemas,
            });
        }

        console.log("AI successfully selected and validated schemas:", validSchemas);
        return validSchemas;

    } catch (error) {
        console.error("AI source selection failed:", error);
        console.log("Falling back to regex-based source detection as a last resort.");
        // The fallback needs to be simple, as it lacks AI context.
        // This is a simplified fallback; a more robust regex fallback would be needed for production.
        return extractDataSources(userQuestion, userConnections);
    }
}

export const chatRouter = createTRPCRouter({
    ask: protectedProcedure
        .input(z.object({ message: z.string() }))
        .mutation(async ({ ctx, input }) => {
            console.log("Processing question:", input.message);

            try {
                // Step 1: Get all user connections first
                const userConnections = await ctx.db.query.connections.findMany({
                    where: eq(connections.userId, ctx.session.user.id),
                });

                if (userConnections.length === 0) {
                    throw new ValidationError("No data connections found. Please connect a data source first.");
                }

                // CRITICAL FIX: Create a lookup map keyed by the UNIQUE schemaName.
                // This is the central change that allows the system to handle multiple accounts of the same type.
                const connectionsBySchema = new Map(userConnections.map(c => [c.schemaName, c]));
                console.log(`User has ${userConnections.length} connections.`);

                // Step 2: Use AI to select sources. It will now return an array of unique schemaNames.
                const requestedSchemaNames = await selectSourcesWithAI(input.message, userConnections);
                console.log("AI-selected schemaNames for querying:", requestedSchemaNames);

                if (requestedSchemaNames.length === 0) {
                    throw new ValidationError("Could not identify any relevant data sources for your question. Please try rephrasing your question or check your connections.");
                }

                // Step 3: Assess data volume for each selected schema
                // The `assessDataVolumeWithRetry` function is flexible enough if we adapt the input.
                // We map schemaName to both serviceName and schemaName fields for compatibility.
                const connectionsToAssess = requestedSchemaNames.map(schemaName => ({
                    serviceName: schemaName, // Use schemaName as the identifier
                    schemaName: schemaName,
                }));
                const dataAssessment = await assessDataVolumeWithRetry(requestedSchemaNames, connectionsToAssess);

                const schemasWithData = dataAssessment.successful.filter(result => result.hasData).map(r => r.source);

                if (schemasWithData.length === 0) {
                    throw new ValidationError("The relevant data sources are connected but contain no data. Please check your data pipeline.");
                }
                console.log("Schemas with data:", schemasWithData);

                // Step 4: Discover schemas for the valid sources, using schemaName as the key
                // Create a map keyed by schemaName to pass to the discovery function.
                const connectionsForDiscovery = new Map(schemasWithData.map(schemaName => {
                    return [schemaName, connectionsBySchema.get(schemaName)];
                }));

                const multiSourceSchemas = await discoverMultiSourceSchemasCached(schemasWithData, connectionsForDiscovery);

                const validSourceSchemas = multiSourceSchemas.filter(s => s.schemas.length > 0);
                if (validSourceSchemas.length === 0) {
                    throw new ValidationError("No schema information (tables) could be found for the selected data sources. Please check your data pipeline's permissions and configuration.");
                }

                // Step 5: Initialize BigQuery client
                let bigquery: BigQuery;
                try {
                    const credentials = env.GOOGLE_CREDENTIALS
                        ? JSON.parse(Buffer.from(env.GOOGLE_CREDENTIALS, 'base64').toString()) as Record<string, unknown>
                        : undefined;
                    bigquery = new BigQuery({
                        projectId: env.GOOGLE_CLOUD_PROJECT_ID,
                        credentials,
                    });
                } catch (error) {
                    throw new ValidationError(`Failed to initialize the data warehouse connection: ${(error as Error).message}`);
                }

                // Step 6: Generate SQL for all valid sources (passing schemaName as the 'source' identifier)
                let sqlQueries: { source: string; query: string; schemaName: string }[];
                try {
                    sqlQueries = await withRetry(
                        () => generateSQLWithGemini(input.message, validSourceSchemas, connectionsForDiscovery, env.GOOGLE_CLOUD_PROJECT_ID),
                        2
                    );
                } catch (error) {
                    throw new LLMError(`The AI failed to generate SQL queries: ${(error as Error).message}`, true);
                }

                if (sqlQueries.length === 0) {
                    throw new LLMError("The AI could not generate a valid query for your question. Please try rephrasing it.");
                }
                console.log(`Generated ${sqlQueries.length} SQL queries for schemas:`, sqlQueries.map(q => q.source));

                // Step 7: Validate generated SQL queries
                const validatedQueries: { source: string; query: string; schemaName: string }[] = [];
                for (const sqlQuery of sqlQueries) {
                    const sourceSchema = validSourceSchemas.find(s => s.source === sqlQuery.source); // source is schemaName
                    const allowedTables = sourceSchema!.schemas.map(t => t.tableName);
                    if (validateSQLQuery(sqlQuery.query, allowedTables)) {
                        validatedQueries.push(sqlQuery);
                    }
                }
                if (validatedQueries.length === 0) {
                    throw new ValidationError("All generated SQL queries failed security validation. This is unusual. Please rephrase your question.");
                }

                // Step 8: Execute queries across multiple sources
                const queryResults = await executeMultiSourceQueries(validatedQueries, bigquery);

                // Step 9: Aggregate results, standardizing data from different sources
                const aggregatedResults = aggregateMultiSourceResults(queryResults);
                console.log(`Aggregated results: ${aggregatedResults.totalRows} total rows from ${queryResults.length - aggregatedResults.failedSources.length} sources`);

                // Step 10: Generate business insights from the combined data
                let insights: string;
                try {
                    const allTableSchemas = validSourceSchemas.flatMap(s => s.schemas);
                    // We need to provide the original serviceName for domain-specific insights
                    const sourceNamesForInsights = aggregatedResults.sourceSummary.map(s => connectionsBySchema.get(s.source)?.serviceName ?? s.source).join(', ');
                    insights = await withRetry(
                        () => generateBusinessInsights(input.message, aggregatedResults.combinedData, sourceNamesForInsights, allTableSchemas),
                        2
                    );
                } catch (error) {
                    console.error("Business insights generation failed:", error);
                    insights = generateFallbackInsights(aggregatedResults, input.message);
                }

                // Step 11: Return the final, comprehensive response
                return {
                    query: sqlQueries.map(q => `--- Query for ${connectionsBySchema.get(q.schemaName)?.serviceName} (${q.schemaName}) ---\n${q.query}`).join('\n\n'),
                    data: aggregatedResults.combinedData,
                    insights,
                    schema: 'multi-source',
                    source: 'multiple', // Keep this generic
                    dataVolume: aggregatedResults.totalRows,
                    availableSources: multiSourceSchemas.map(s => ({
                        source: connectionsBySchema.get(s.source)?.serviceName ?? s.source, // Show user-friendly name
                        schemaName: s.source,
                        tableCount: s.schemas.length,
                        hasData: s.schemas.length > 0,
                    })),
                    totalSources: multiSourceSchemas.length,
                    sourceResults: aggregatedResults.sourceSummary.map(summary => ({
                        ...summary,
                        // Augment with user-friendly serviceName
                        serviceName: connectionsBySchema.get(summary.source)?.serviceName ?? summary.source,
                    })),
                    failedSources: aggregatedResults.failedSources.map(schema => connectionsBySchema.get(schema)?.serviceName ?? schema),
                };

            } catch (error) {
                console.error("Pipeline error:", error);
                if (error instanceof PipelineError) {
                    const userMessage = generateUserFriendlyErrorMessage(error);
                    throw new Error(userMessage);
                } else {
                    console.error("Unexpected error:", error);
                    throw new Error("An unexpected error occurred while processing your request. Our team has been notified.");
                }
            }
        }),
});