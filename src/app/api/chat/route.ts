/* eslint-disable @typescript-eslint/no-unsafe-argument */
import { google } from "@ai-sdk/google";
import { embed, generateText, stepCountIs, tool, type ModelMessage } from "ai";
import { and, cosineDistance, eq, inArray, lt } from "drizzle-orm";
import { NextResponse } from "next/server";
import z from "zod";
import { bigquery, projectId } from "~/lib/bigquery";
import { parseChatResponse } from "~/lib/chat/response-schema";
import { buildSystemPrompt } from "~/lib/chat/system-prompt";
import { auth } from "~/server/auth";
import { db } from "~/server/db";
import { chats, connections, messages, sources, sourceTables, userUsage } from "~/server/db/schema";

type ChatResponse = {
    msgText: string;
    generatedInsights: string;
    data: Array<{
        dataType: string;
        chartTitle: string;
        data: Record<string, unknown>[];
    }>;
    chatTitle?: string;
    inputTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
    steps?: string[];
};

const MAX_HISTORY_MESSAGES = 20;

// Suppress TypeScript strict mode for BigQuery SDK compatibility and AI SDK tool functions
/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-explicit-any */

export async function POST(request: Request) {
    console.log("[Chat API] Received POST request");

    const session = await auth();
    if (!session?.user?.id) {
        console.error("[Chat API] Unauthorized: No user session found.");
        return NextResponse.json(
            { error: "Unauthorized" },
            { status: 401 }
        );
    }

    const userId = session.user.id;
    console.log("[Chat API] Authenticated user", { userId });

    // Check if user is beta tier and enforce daily chat limits
    const userTier = session.user.tier;
    if (userTier === 'beta') {
        const today: string = new Date().toISOString().split('T')[0]!; // YYYY-MM-DD format

        // Get today's usage
        const todayUsage = await db
            .select({ chatMessages: userUsage.chatMessages, id: userUsage.id })
            .from(userUsage)
            .where(and(
                eq(userUsage.userId, userId),
                eq(userUsage.date, today)
            ))
            .limit(1);

        const currentUsage = todayUsage[0]?.chatMessages ?? 0;
        const dailyLimit = 10; // Beta users get 10 chat messages per day

        if (currentUsage >= dailyLimit) {
            console.log("[Chat API] Daily chat limit reached for beta user", { userId, currentUsage, dailyLimit });

            // Handle quota exceeded as a normal assistant message instead of error
            const body = await request.json() as { message?: string; chatId?: string };
            const message = body.message;
            const chatId = body.chatId;

            if (!message || typeof message !== 'string') {
                console.error("[Chat API] Invalid request: Message is required and must be a string.", { message, chatId });
                return NextResponse.json(
                    { error: "Message is required and must be a string" },
                    { status: 400 }
                );
            }

            let currentChatId = chatId;

            // Create or verify chat
            if (!currentChatId || currentChatId === 'new') {
                console.log("[Chat API] Creating new chat for quota exceeded message...");
                const newChat = await db.insert(chats).values({
                    userId,
                }).returning();
                currentChatId = newChat[0]!.id;
            } else {
                const existingChat = await db.query.chats.findFirst({
                    where: (chat, { eq, and }) => and(
                        eq(chat.id, currentChatId!),
                        eq(chat.userId, userId)
                    ),
                });
                if (!existingChat) {
                    console.error(`[Chat API] Chat not found or user ${userId} is not authorized for chat ${currentChatId}.`);
                    return NextResponse.json(
                        { error: "Chat not found or unauthorized" },
                        { status: 404 }
                    );
                }
            }

            // Save user message
            await db.insert(messages).values({
                chatId: currentChatId,
                role: 'user',
                msgText: message,
            });

            // Save quota exceeded assistant message
            const quotaMessage = `You've reached your daily chat limit of ${dailyLimit} messages for beta users. Please try again tomorrow! 🚀`;
            await db.insert(messages).values({
                chatId: currentChatId,
                role: 'assistant',
                msgText: quotaMessage,
                generatedInsights: "",
                responseData: {},
            });

            // Return normal response structure
            const responsePayload: ChatResponse = {
                msgText: quotaMessage,
                generatedInsights: "",
                data: [],
            };

            const response = NextResponse.json(responsePayload);
            response.headers.set('X-Chat-Id', currentChatId);
            console.log("[Chat API] Returned quota exceeded message for beta user.");
            return response;
        }

        // Increment usage
        if (todayUsage[0]) {
            // Update existing record
            await db
                .update(userUsage)
                .set({ chatMessages: currentUsage + 1, updatedAt: new Date() })
                .where(eq(userUsage.id, todayUsage[0].id));
        } else {
            // Insert new record
            await db
                .insert(userUsage)
                .values({
                    userId,
                    date: today,
                    chatMessages: 1,
                });
        }

        console.log("[Chat API] Beta user usage updated", { userId, currentUsage: currentUsage + 1, dailyLimit });
    }

    const body = await request.json() as { message?: string; chatId?: string };
    const message = body.message;
    const chatId = body.chatId;
    console.log("[Chat API] Request body parsed", { message, chatId });

    if (!message || typeof message !== 'string') {
        console.error("[Chat API] Invalid request: Message is required and must be a string.", { message, chatId });
        return NextResponse.json(
            { error: "Message is required and must be a string" },
            { status: 400 }
        );
    }

    let currentChatId = chatId;
    const historicalMessages: ModelMessage[] = [];

    try {
        if (!currentChatId || currentChatId === 'new') {
            console.log("[Chat API] No chatId provided or is 'new', creating a new chat...");
            const newChat = await db.insert(chats).values({
                userId,
            }).returning();
            currentChatId = newChat[0]!.id;
            console.log("[Chat API] Created new chat successfully", { chatId: currentChatId });
        } else {
            console.log(`[Chat API] Using existing chat ID: ${currentChatId}. Verifying ownership...`);
            const existingChat = await db.query.chats.findFirst({
                where: (chat, { eq, and }) => and(
                    eq(chat.id, currentChatId!),
                    eq(chat.userId, userId)
                ),
            });

            if (!existingChat) {
                console.error(`[Chat API] Chat not found or user ${userId} is not authorized for chat ${currentChatId}.`);
                return NextResponse.json(
                    { error: "Chat not found or unauthorized" },
                    { status: 404 }
                );
            }
            console.log(`[Chat API] Chat ${currentChatId} verified. Fetching historical messages.`);

            const chatMessages = await db.query.messages.findMany({
                where: eq(messages.chatId, currentChatId),
                orderBy: (message, { asc }) => [asc(message.createdAt)],
            });

            // Limit context window to reduce tokens and latency
            const recentMessages = chatMessages.slice(-MAX_HISTORY_MESSAGES);

            for (const msg of recentMessages) {
                if (msg.role === 'user') {
                    historicalMessages.push({ role: 'user' as const, content: msg.msgText ?? '' });
                } else if (msg.role === 'assistant') {
                    // Include msgText + data summary + key insights for continuity
                    let contextContent = msg.msgText ?? '';

                    // Add data summary so AI remembers what it previously found
                    if (msg.responseData && Array.isArray(msg.responseData)) {
                        const dataSummary = (msg.responseData as Array<{ dataType: string; data: Record<string, unknown>[] }>)
                            .map(d => `[${d.dataType}: ${d.data?.length ?? 0} rows]`)
                            .join(', ');
                        if (dataSummary) {
                            contextContent += `\n\nData returned: ${dataSummary}`;
                        }
                    }

                    // Include key insights if available (trimmed to save tokens)
                    if (msg.generatedInsights) {
                        const trimmedInsights = msg.generatedInsights.substring(0, 300);
                        contextContent += `\n\nKey insights: ${trimmedInsights}`;
                    }

                    historicalMessages.push({ role: 'assistant' as const, content: contextContent });
                }
            }
            console.log(`[Chat API] Loaded ${historicalMessages.length} historical messages (of ${chatMessages.length} total) for chat ${currentChatId}.`);

            await db.update(chats)
                .set({ updatedAt: new Date() })
                .where(eq(chats.id, currentChatId));
            console.log(`[Chat API] Updated 'updatedAt' timestamp for chat ${currentChatId}.`);
        }

        await db.insert(messages).values({
            chatId: currentChatId,
            role: 'user',
            msgText: message,
        });
        console.log(`[Chat API] Saved user message to chat ${currentChatId}.`);

    } catch (error) {
        console.error("[Chat API] Error during chat creation/validation/message saving:", error);
        return NextResponse.json(
            { error: "Failed to create or access chat" },
            { status: 500 }
        );
    }
    console.log()
    const model = google("gemini-2.5-flash");

    // ✅ Track all data sources
    const allData: Record<string, Record<string, unknown>[]> = {};

    // Enhanced Schema Discovery Tool
    const listConnectionsTool = tool({
        description: 'List all available data connections from the user\'s connected data sources',
        parameters: z.object({
            serviceType: z.string().optional().describe('Filter connections by service type (e.g., postgres, mysql, salesforce)'),
        }),
        // @ts-expect-error - AI SDK tool function typing
        execute: async (args: { serviceType?: string }) => {
            console.log("[Tool Call] listConnections executed with args:", args);
            try {
                const userConnections = await db.query.connections.findMany({
                    where: eq(connections.userId, userId),
                    orderBy: (connection, { desc }) => [desc(connection.succeededAt)],
                });

                if (userConnections.length === 0) {
                    console.log("[Tool Result] listConnections: No data connections found for user.");
                    return {
                        success: false,
                        error: 'No data connections found. Please connect a data source first.',
                        connections: []
                    };
                }

                const filtered = args.serviceType && args.serviceType.toLowerCase() !== "all"
                    ? userConnections.filter(conn =>
                        conn.serviceName.toLowerCase().includes(args.serviceType!.toLowerCase())
                    )
                    : userConnections;

                const result = {
                    success: true,
                    connections: filtered.map(conn => ({
                        id: conn.id,
                        serviceName: conn.serviceName,
                        dataset: conn.schemaName,
                        projectId: projectId,
                        setupState: conn.setupState,
                        syncState: conn.syncState,
                        lastSynced: conn.succeededAt,
                        description: `${conn.serviceName} data source`,
                        fullTableFormat: `\`${projectId}.${conn.schemaName}.table_name\``
                    })),
                    totalConnections: filtered.length,
                    availableServices: [...new Set(filtered.map(c => c.serviceName))],
                    note: `All table references must use format: \`${projectId}.schemaName.tableName\``
                };
                console.log(`[Tool Result] listConnections: Found ${result.totalConnections} connections.`);
                return result;
            } catch (error) {
                console.error("[Tool Error] listConnections failed:", error);
                return {
                    success: false,
                    error: error instanceof Error ? error.message : 'Unknown error',
                    connections: []
                };
            }
        },
    });

    // ✅ NEW: Semantic search tool for finding relevant tables using embeddings
    const findRelevantTablesTool = tool({
        description: 'Find relevant tables in the connected data sources using semantic search. Use this to discover which tables are relevant to the user\'s question before querying.',
        parameters: z.object({
            query: z.string().describe('Natural language description of what data you need (e.g., "customer purchases and order history", "user engagement metrics")'),
            maxResults: z.number().optional().default(5).describe('Maximum number of relevant tables to return (default: 5)')
        }),
        // @ts-expect-error - AI SDK tool function typing
        execute: async (args: { query: string; maxResults?: number }) => {
            console.log("[Tool Call] findRelevantTables executed with args:", args);
            try {
                // Validate query parameter
                if (!args.query || args.query.trim().length === 0) {
                    console.warn("[Tool Warning] findRelevantTables called without a query argument");
                    return {
                        success: false,
                        error: 'Query parameter is required to search for relevant tables',
                        relevantTables: []
                    };
                }

                // Generate embedding for the user's query
                const { embedding: queryEmbedding } = await embed({
                    model: google.textEmbeddingModel("gemini-embedding-001"),
                    value: args.query,
                    maxRetries: 3,
                });

                // Use pgvector cosine similarity to find most similar tables
                // The <-> operator calculates cosine distance (lower = more similar)
                const maxResults = args.maxResults ?? 8;

                const distance = cosineDistance(sourceTables.embedding, queryEmbedding);

                // Get user's connected service names and schema names for pre-filtering and path building
                const userConnections = await db.query.connections.findMany({
                    where: eq(connections.userId, userId),
                    columns: { serviceName: true, schemaName: true },
                });
                const userServiceNames = [...new Set(userConnections.map(c => c.serviceName))];
                // Map serviceName → ordered list of schemaNames (most recently synced first)
                const serviceToSchemas: Record<string, string[]> = {};
                for (const c of userConnections) {
                    serviceToSchemas[c.serviceName] ??= [];
                    serviceToSchemas[c.serviceName]!.push(c.schemaName);
                }

                const relevantTables = await db
                    .select({
                        id: sourceTables.id,
                        tableName: sourceTables.tableName,
                        summary: sourceTables.summary,
                        rawSchema: sourceTables.rawSchema,
                        distance: distance,
                        sourceType: sources.fivetranServiceName,
                    })
                    .from(sourceTables)
                    .innerJoin(sources, eq(sourceTables.sourceId, sources.id))
                    .where(
                        and(
                            // Only search tables from user's connected sources
                            userServiceNames.length > 0
                                ? inArray(sources.fivetranServiceName, userServiceNames)
                                : undefined,
                            // Relevance threshold: allow broader matches so we don't miss relevant tables
                            lt(distance, 0.7),
                        ),
                    )
                    .orderBy(distance)
                    .limit(maxResults);

                console.log("[Tool Logic] relevant tables: ", relevantTables);

                if (!relevantTables || relevantTables.length === 0) {
                    console.log("[Tool Result] findRelevantTables: No tables found");
                    return {
                        success: false,
                        message: "No relevant tables found. The data source may not have been indexed yet.",
                        tables: []
                    };
                }


                const results = relevantTables.map((row) => {
                    const schemas = serviceToSchemas[row.sourceType ?? ''] ?? [];
                    const primarySchema = schemas[0] ?? 'unknown_schema';
                    const columns = (row.rawSchema as Array<{ name: string; type: string }>) ?? [];

                    return {
                        tableName: row.tableName,
                        fullPath: `\`${projectId}.${primarySchema}.${row.tableName}\``,
                        alternativePaths: schemas.slice(1).map(s => `\`${projectId}.${s}.${row.tableName}\``),
                        sourceType: row.sourceType,
                        summary: row.summary,
                        columns: columns.map(c => `${c.name} (${c.type})`),
                        idColumns: columns.filter(c => c.name.endsWith('_id') || c.name === 'id').map(c => c.name),
                        relevanceScore: (1 - (row.distance as number)).toFixed(3),
                    };
                });

                console.log(`[Tool Result] findRelevantTables: Found ${results.length} relevant tables`);
                return {
                    success: true,
                    tables: results,
                    count: results.length,
                    note: "Use the fullPath field directly in your SQL queries. The idColumns field shows potential JOIN keys."
                };
            } catch (error) {
                console.error("[Tool Error] findRelevantTables failed:", error);
                return {
                    success: false,
                    error: error instanceof Error ? error.message : 'Unknown error',
                    tables: [],
                    fallbackInstructions: 'Embedding search failed. Use listConnections to get available datasets, then use getDatasetTables with the schemaName to discover tables manually.'
                };
            }
        },
    });

    const executeQueryTool = tool({
        description: 'Execute a SQL query against BigQuery',
        parameters: z.object({
            tableName: z.string().describe('Full table name: project.dataset.table'),
            query: z.string().describe('Simple SQL query string to execute'),
            maxResults: z.number().optional().default(200).describe('Max rows to return (default: 200; increase only for raw data exports)'),
            dataKey: z.string().optional().default('final_data').describe('Data key to store results under (e.g., chart_data, table_data, final_data)')
        }),
        // @ts-expect-error - AI SDK tool function typing
        execute: async (args: { tableName: string; query: string; maxResults?: number; dataKey?: string }) => {
            console.log("[Tool Call] executeQuery executed with args:", args);
            try {
                // Validate table name has project ID
                const currentProjectId = projectId;
                const hasProjectId = currentProjectId ? args.tableName.includes(currentProjectId) : true;
                if (!hasProjectId && currentProjectId) {
                    console.warn("[Tool Result] executeQuery: Table name missing project ID.", { tableName: args.tableName });
                    return {
                        success: false,
                        error: `Table name must include project ID. Use format: \`${currentProjectId}.dataset.table\``,
                        hint: `Example: \`${currentProjectId}.your_dataset.your_table\``
                    };
                }

                // Use the provided query string directly, just add LIMIT if not present
                let query = args.query.trim();

                // Add LIMIT if not already present in the query
                if (!query.toLowerCase().includes('limit')) {
                    query += ` LIMIT ${args.maxResults ?? 200}`;
                }

                console.log("[Tool Logic] executeQuery: Built query:", { query });

                // Dry-run to estimate cost before executing
                let estimatedMB = 0;
                try {
                    const [dryRunJob] = await bigquery.createQueryJob({
                        query,
                        location: 'US',
                        dryRun: true,
                    });
                    const bytesProcessed = Number(dryRunJob.metadata?.statistics?.totalBytesProcessed ?? 0);
                    estimatedMB = Math.round(bytesProcessed / 1024 / 1024);
                    console.log(`[Tool Logic] executeQuery: Dry-run estimate: ${estimatedMB} MB`);
                } catch {
                    console.warn("[Tool Logic] executeQuery: Dry-run failed, proceeding anyway");
                }

                // Cost guard: refuse queries that would scan more than 500MB
                const SCAN_LIMIT_MB = 500;
                if (estimatedMB > SCAN_LIMIT_MB) {
                    console.warn(`[Tool Logic] executeQuery: Blocked — estimated scan ${estimatedMB}MB exceeds ${SCAN_LIMIT_MB}MB limit`);
                    return {
                        success: false,
                        error: `Query would scan ~${estimatedMB}MB which exceeds the ${SCAN_LIMIT_MB}MB safety limit.`,
                        suggestedAction: 'Add a date range filter (e.g., WHERE date >= DATE_SUB(CURRENT_DATE(), INTERVAL 12 MONTH)) or aggregate more aggressively to reduce data scanned.',
                        estimatedScanMB: estimatedMB,
                    };
                }

                const options = {
                    query: query,
                    location: 'US',
                    maxResults: args.maxResults ?? 200,
                    jobTimeoutMs: 30_000, // 30-second timeout for query execution
                };

                const [job] = await bigquery.createQueryJob(options);
                const [rows] = await job.getQueryResults({ timeoutMs: 30_000 });

                // Store the data based on the specified key
                const dataKey = args.dataKey ?? 'final_data';
                allData[dataKey] = rows;

                console.log(`[Tool Result] executeQuery: Successfully executed, returned ${rows.length} rows to ${dataKey}. Scanned ~${estimatedMB} MB.`);
                return {
                    success: true,
                    data: rows,
                    rowCount: rows.length,
                    jobId: job.id,
                    executedQuery: query,
                    dataKey: dataKey,
                    estimatedScanMB: estimatedMB,
                };
            } catch (error) {
                console.error("[Tool Error] executeQuery failed:", error);
                const errorMsg = error instanceof Error ? error.message : 'Unknown error';

                let retryHint: string;
                let suggestedAction: string;

                if (errorMsg.includes('Not found')) {
                    retryHint = 'Table or column not found.';
                    suggestedAction = 'Call getDatasetTables with the schemaName to verify exact table and column names, then retry with corrected names.';
                } else if (errorMsg.includes('Syntax error')) {
                    retryHint = 'SQL syntax error.';
                    suggestedAction = 'Common fixes: use backtick-quoted aliases (not double quotes), ensure proper BigQuery date functions (FORMAT_DATE, DATE_TRUNC), check for missing commas or parentheses.';
                } else if (errorMsg.includes('Access Denied') || errorMsg.includes('permission')) {
                    retryHint = 'Access denied to this table.';
                    suggestedAction = 'Verify the dataset name using listConnections. The user may not have access to this particular dataset.';
                } else if (errorMsg.includes('timeout') || errorMsg.includes('deadline')) {
                    retryHint = 'Query timed out — too much data.';
                    suggestedAction = 'Add stricter WHERE clauses (e.g., filter by date range) and reduce the LIMIT. Try querying a smaller time window.';
                } else {
                    retryHint = 'Query execution failed.';
                    suggestedAction = 'Try simplifying the query. Break complex queries into smaller parts. Verify table/column names with getDatasetTables.';
                }

                return {
                    success: false,
                    error: retryHint,
                    suggestedAction,
                    failedQuery: args.query,
                };
            }
        },
    });

    interface TableSchema {
        tableName: string;
        columns: Array<{
            columnName: string;
            dataType: string;
            isNullable: string;
            description?: string;
        }>;
    }
    async function getTableSchemasFromBigQuery(schemaName: string): Promise<TableSchema[]> {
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

    // Try to get cached schema from PostgreSQL (stored during embedding generation)
    async function getCachedTableSchemas(schemaName: string): Promise<TableSchema[] | null> {
        try {
            // Find the connection to get the source type
            const connection = await db.query.connections.findFirst({
                where: eq(connections.schemaName, schemaName),
            });
            if (!connection) return null;

            // Look up the source and its cached tables
            const source = await db.query.sources.findFirst({
                where: eq(sources.fivetranServiceName, connection.serviceName),
            });
            if (!source) return null;

            const cachedTables = await db.query.sourceTables.findMany({
                where: eq(sourceTables.sourceId, source.id),
            });
            if (cachedTables.length === 0) return null;

            // Convert rawSchema (stored during embedding generation) to TableSchema format
            return cachedTables.map((t) => ({
                tableName: t.tableName,
                columns: (t.rawSchema as Array<{ name: string; type: string; nullable: boolean }> | null)?.map((col) => ({
                    columnName: col.name,
                    dataType: col.type,
                    isNullable: col.nullable ? "YES" : "NO",
                })) ?? [],
            }));
        } catch (error) {
            console.warn("[getDatasetTables] Cache lookup failed, will fall back to BigQuery:", error);
            return null;
        }
    }

    // Dataset Tables Tool — uses PostgreSQL cache first, falls back to BigQuery
    const getDatasetTablesTool = tool({
        description: 'Get information about all tables in a BigQuery dataset/schema. IMPORTANT: Use the "schemaName" parameter with the value from listConnections "dataset" field.',
        parameters: z.object({
            schemaName: z.string().describe('The dataset/schema name from the connection list (the "dataset" field from listConnections). Do NOT pass projectId separately.'),
        }),
        // @ts-expect-error - AI SDK tool function typing
        execute: async (args: Record<string, unknown>) => {
            console.log("[Tool Call] getDatasetTables executed with args:", args);

            // Handle both correct (schemaName) and common AI mistakes (datasetName, dataset)
            const schemaName = (args.schemaName ?? args.datasetName ?? args.dataset) as string | undefined;

            if (!schemaName) {
                console.error("[Tool Error] getDatasetTables: No schemaName provided. Args received:", args);
                return {
                    success: false,
                    error: 'schemaName is required. Use the "dataset" field from listConnections as the schemaName parameter.',
                    hint: 'Call listConnections first to get the dataset name, then pass it as schemaName.',
                };
            }

            try {
                // Try cached schema from PostgreSQL first (free, fast)
                const cached = await getCachedTableSchemas(schemaName);
                if (cached && cached.length > 0) {
                    console.log(`[Tool Result] getDatasetTables: Returned ${cached.length} tables from cache`);
                    return cached;
                }

                // Fall back to BigQuery INFORMATION_SCHEMA (billable, slower)
                console.log("[Tool Logic] No cached schema found, querying BigQuery");
                const tableSchemas = await getTableSchemasFromBigQuery(schemaName);
                console.log("[Tool Logic] Discovered tables: ", tableSchemas);
                return tableSchemas;
            } catch (error) {
                console.error("[Tool Error] getDatasetTables failed:", error);
                return {
                    success: false,
                    error: error instanceof Error ? error.message : 'Unknown error',
                    projectId,
                    dataset: schemaName,
                };
            }
        },
    });

    // Get sample rows from a table to understand actual data values before writing queries
    const getSampleDataTool = tool({
        description: 'Get sample rows from a table to understand actual data values, date formats, enum values, and column content. Call this after findRelevantTables and before writing complex queries on an unfamiliar table.',
        parameters: z.object({
            tableName: z.string().describe('Full table path from findRelevantTables fullPath (e.g., `project.dataset.table`)'),
            columns: z.array(z.string()).optional().describe('Specific column names to sample (optional, defaults to all columns)'),
            limit: z.number().optional().default(5).describe('Number of sample rows (default: 5, max: 10)'),
        }),
        // @ts-expect-error - AI SDK tool function typing
        execute: async (args: { tableName: string; columns?: string[]; limit?: number }) => {
            console.log("[Tool Call] getSampleData executed with args:", args);
            try {
                const limitVal = Math.min(args.limit ?? 5, 10);
                const colClause = args.columns?.length
                    ? args.columns.map(c => `\`${c}\``).join(', ')
                    : '*';
                const query = `SELECT ${colClause} FROM ${args.tableName} LIMIT ${limitVal}`;

                // Dry-run guard — sample queries should be cheap
                let estimatedMB = 0;
                try {
                    const [dryRunJob] = await bigquery.createQueryJob({ query, location: 'US', dryRun: true });
                    estimatedMB = Math.round(Number(dryRunJob.metadata?.statistics?.totalBytesProcessed ?? 0) / 1024 / 1024);
                } catch { /* proceed */ }

                if (estimatedMB > 50) {
                    return {
                        success: false,
                        error: `Sample query would scan ~${estimatedMB}MB. Specify column names to reduce scan size.`,
                        suggestedAction: 'Pass the specific columns you need as the columns parameter.',
                    };
                }

                const [job] = await bigquery.createQueryJob({ query, location: 'US', jobTimeoutMs: 15_000 });
                const [rows] = await job.getQueryResults({ timeoutMs: 15_000 });

                console.log(`[Tool Result] getSampleData: Returned ${rows.length} sample rows from ${args.tableName}`);
                return {
                    success: true,
                    sampleRows: rows,
                    rowCount: rows.length,
                    note: 'Use these sample values to understand date formats, categories, and value ranges when writing your SQL query.',
                };
            } catch (error) {
                console.error("[Tool Error] getSampleData failed:", error);
                return {
                    success: false,
                    error: error instanceof Error ? error.message : 'Unknown error',
                };
            }
        },
    });

    // Get statistical summaries for columns (min, max, distinct count, null count)
    const getColumnStatsTool = tool({
        description: 'Get statistical summaries for specific columns: min/max values, distinct count, and null count. Use for date columns to confirm available date ranges, or numeric columns to understand value distributions before querying.',
        parameters: z.object({
            tableName: z.string().describe('Full table path from findRelevantTables fullPath (e.g., `project.dataset.table`)'),
            columns: z.array(z.string()).describe('Column names to get statistics for (e.g., ["created_at", "revenue", "status"])'),
        }),
        // @ts-expect-error - AI SDK tool function typing
        execute: async (args: { tableName: string; columns: string[] }) => {
            console.log("[Tool Call] getColumnStats executed with args:", args);
            try {
                if (!args.columns.length) {
                    return { success: false, error: 'At least one column name is required.' };
                }

                const statsParts = args.columns.map(col =>
                    `MIN(\`${col}\`) AS \`${col}_min\`, MAX(\`${col}\`) AS \`${col}_max\`, COUNT(DISTINCT \`${col}\`) AS \`${col}_distinct\`, COUNTIF(\`${col}\` IS NULL) AS \`${col}_nulls\``
                ).join(', ');
                const query = `SELECT COUNT(*) AS total_rows, ${statsParts} FROM ${args.tableName}`;

                // Cost guard for stats queries
                let estimatedMB = 0;
                try {
                    const [dryRunJob] = await bigquery.createQueryJob({ query, location: 'US', dryRun: true });
                    estimatedMB = Math.round(Number(dryRunJob.metadata?.statistics?.totalBytesProcessed ?? 0) / 1024 / 1024);
                } catch { /* proceed */ }

                if (estimatedMB > 200) {
                    return {
                        success: false,
                        error: `Stats query would scan ~${estimatedMB}MB. Try with fewer columns.`,
                        suggestedAction: 'Specify only 1-2 key columns (e.g., the date column and one metric column).',
                    };
                }

                const [job] = await bigquery.createQueryJob({ query, location: 'US', jobTimeoutMs: 30_000 });
                const [rows] = await job.getQueryResults({ timeoutMs: 30_000 });

                const rawRow = rows[0] as Record<string, unknown> | undefined;
                if (!rawRow) return { success: false, error: 'No data returned from stats query.' };

                const columnStats: Record<string, { min: unknown; max: unknown; distinctCount: unknown; nullCount: unknown }> = {};
                for (const col of args.columns) {
                    columnStats[col] = {
                        min: rawRow[`${col}_min`],
                        max: rawRow[`${col}_max`],
                        distinctCount: rawRow[`${col}_distinct`],
                        nullCount: rawRow[`${col}_nulls`],
                    };
                }

                console.log(`[Tool Result] getColumnStats: Stats for ${args.columns.length} columns from ${args.tableName}`);
                return {
                    success: true,
                    totalRows: rawRow.total_rows,
                    columnStats,
                    note: 'Use min/max dates to set appropriate WHERE clauses and avoid scanning empty date ranges.',
                };
            } catch (error) {
                console.error("[Tool Error] getColumnStats failed:", error);
                return {
                    success: false,
                    error: error instanceof Error ? error.message : 'Unknown error',
                };
            }
        },
    });

    const systemPrompt = buildSystemPrompt();
    console.log("[Chat API] Starting AI generation with generateText (streaming)");

    const steps: string[] = [];

    // Map tool names to user-friendly descriptions
    const toolDescriptions: Record<string, string> = {
        findRelevantTables: "Searching for relevant data...",
        listConnections: "Checking your connections...",
        executeQuery: "Running query...",
        getDatasetTables: "Discovering table schemas...",
        getSampleData: "Previewing sample data...",
        getColumnStats: "Analyzing column statistics...",
    };

    // Create a streaming response for real-time status updates
    const encoder = new TextEncoder();
    const { readable, writable } = new TransformStream();
    const writer = writable.getWriter();

    const sendEvent = async (event: { type: string; message?: string; data?: unknown }) => {
        try {
            await writer.write(encoder.encode(JSON.stringify(event) + "\n"));
        } catch {
            // Stream may be closed
        }
    };

    // Run AI generation in the background, streaming status events
    const processAI = async () => {
        try {
            await sendEvent({ type: "status", message: "Starting analysis..." });

            const { text: completion, usage } = await generateText({
                model,
                messages: [
                    { role: "system", content: systemPrompt },
                    ...historicalMessages,
                    { role: 'user', content: message ?? '' }
                ],
                tools: {
                    findRelevantTables: findRelevantTablesTool,
                    listConnections: listConnectionsTool,
                    executeQuery: executeQueryTool,
                    getDatasetTables: getDatasetTablesTool,
                    getSampleData: getSampleDataTool,
                    getColumnStats: getColumnStatsTool,
                },
                onStepFinish: async (step) => {
                    if (step.toolCalls && step.toolCalls.length > 0) {
                        for (const toolCall of step.toolCalls) {
                            steps.push(`Called tool: ${toolCall.toolName} with args: ${JSON.stringify(toolCall.input)}`);
                            const friendlyMessage = toolDescriptions[toolCall.toolName] ?? `Processing ${toolCall.toolName}...`;
                            await sendEvent({ type: "status", message: friendlyMessage });
                        }
                    } else {
                        steps.push(`Generated text step`);
                        await sendEvent({ type: "status", message: "Generating response..." });
                    }
                },
                stopWhen: stepCountIs(15)
            });

            console.log("[Chat API] AI generation finished. Raw completion:", completion);
            console.log("[Chat API] Token usage:", usage);
            console.log("[Chat API] Steps taken:", steps);

            // Parse response using Zod-validated parser
            const aiResponse = parseChatResponse(completion);
            console.log("[Chat API] Parsed response:", { msgText: aiResponse.msgText.substring(0, 100), dataItems: aiResponse.data.length });

            for (const dataItem of aiResponse.data) {
                allData[dataItem.dataType] = dataItem.data;
            }

            // Save to database with token tracking
            await db.insert(messages).values({
                chatId: currentChatId,
                role: 'assistant',
                msgText: aiResponse.msgText,
                generatedInsights: aiResponse.generatedInsights ?? "",
                responseData: aiResponse.data,
                inputTokens: usage?.inputTokens ?? null,
                outputTokens: usage?.outputTokens ?? null,
                totalTokens: usage?.totalTokens ?? null,
            });

            // Update daily token usage
            if (usage) {
                const today: string = new Date().toISOString().split('T')[0]!;
                const todayUsage = await db
                    .select({ id: userUsage.id, totalInputTokens: userUsage.totalInputTokens, totalOutputTokens: userUsage.totalOutputTokens })
                    .from(userUsage)
                    .where(and(eq(userUsage.userId, userId), eq(userUsage.date, today)))
                    .limit(1);

                if (todayUsage[0]) {
                    await db.update(userUsage).set({
                        totalInputTokens: (todayUsage[0].totalInputTokens ?? 0) + (usage.inputTokens ?? 0),
                        totalOutputTokens: (todayUsage[0].totalOutputTokens ?? 0) + (usage.outputTokens ?? 0),
                        updatedAt: new Date(),
                    }).where(eq(userUsage.id, todayUsage[0].id));
                }
            }

            // Update chat title if this is a new chat and a title was generated
            const wasNewChat = chatId === 'new' || !chatId;
            if (wasNewChat && aiResponse.chatTitle) {
                await db.update(chats)
                    .set({ title: aiResponse.chatTitle })
                    .where(eq(chats.id, currentChatId));
                console.log(`[Chat API] Updated chat ${currentChatId} with title: ${aiResponse.chatTitle}`);
            }

            // Build the final response payload
            const responsePayload: ChatResponse = {
                msgText: aiResponse.msgText,
                generatedInsights: aiResponse.generatedInsights ?? "",
                data: aiResponse.data,
                ...(aiResponse.chatTitle && { chatTitle: aiResponse.chatTitle }),
                ...(usage && {
                    inputTokens: usage.inputTokens,
                    outputTokens: usage.outputTokens,
                    totalTokens: usage.totalTokens
                }),
                steps: steps.length > 0 ? steps : undefined,
            };

            // Send final result through the stream
            await sendEvent({ type: "result", data: responsePayload });
            console.log("[Chat API] Sent streaming result.");
        } catch (error) {
            console.error("[Chat API] Error during AI processing:", error);
            await sendEvent({
                type: "result",
                data: {
                    msgText: "Sorry, something went wrong while processing your request. Please try again.",
                    generatedInsights: "",
                    data: [],
                } satisfies ChatResponse,
            });
        } finally {
            await writer.close();
        }
    };

    // Start the AI processing in the background (don't await - the stream will handle it)
    void processAI();

    // Return the streaming response with the chat ID header
    return new Response(readable, {
        headers: {
            'Content-Type': 'text/plain; charset=utf-8',
            'Transfer-Encoding': 'chunked',
            'X-Chat-Id': currentChatId,
        },
    });
}