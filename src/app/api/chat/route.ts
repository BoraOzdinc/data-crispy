/* eslint-disable @typescript-eslint/no-unsafe-argument */
import { google } from "@ai-sdk/google";
import { embed, generateText, stepCountIs, tool, type ModelMessage } from "ai";
import { and, cosineDistance, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import z from "zod";
import { bigquery, projectId } from "~/lib/bigquery";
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

            for (const msg of chatMessages) {
                if (msg.role === 'user') {
                    // For user messages, return only msgText
                    historicalMessages.push({ role: msg.role as 'user' | 'assistant', content: msg.msgText ?? '' });
                } else if (msg.role === 'assistant') {
                    // For assistant messages, return the whole thing with msgText, generatedInsights, and data if possible
                    const assistantContent = `msgText: ${msg.msgText ?? ''}\ngeneratedInsights: ${msg.generatedInsights ?? ''}`;
                    historicalMessages.push({ role: msg.role as 'user' | 'assistant', content: assistantContent });
                }
            }
            console.log(`[Chat API] Loaded ${historicalMessages.length} historical messages for chat ${currentChatId}.`);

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
                // Generate embedding for the user's query
                const { embedding: queryEmbedding } = await embed({
                    model: google.textEmbeddingModel("text-embedding-005"),
                    value: args.query,
                });

                // Use pgvector cosine similarity to find most similar tables
                // The <-> operator calculates cosine distance (lower = more similar)
                const maxResults = args.maxResults ?? 5;

                // Use Drizzle's select with sql for vector similarity
                const distance = cosineDistance(sourceTables.embedding, queryEmbedding);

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


                const results = relevantTables.map((row) => ({
                    tableName: row.tableName,
                    sourceType: row.sourceType,
                    summary: row.summary,
                    columns: row.rawSchema,
                    relevanceScore: (1 - (row.distance as number)).toFixed(3) // Convert distance to similarity score
                }));

                console.log(`[Tool Result] findRelevantTables: Found ${results.length} relevant tables`);
                return {
                    success: true,
                    tables: results,
                    count: results.length,
                    note: "These tables were found using semantic similarity to your query. Use the listConnections tool to see full schemaNames."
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
            maxResults: z.number().optional().default(1000).describe('Max rows to return (default: 1000)'),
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
                    query += ` LIMIT ${args.maxResults ?? 1000}`;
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

                const options = {
                    query: query,
                    location: 'US',
                    maxResults: args.maxResults ?? 1000,
                };

                const [job] = await bigquery.createQueryJob(options);
                const [rows] = await job.getQueryResults();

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
                return {
                    success: false,
                    error: error instanceof Error ? error.message : 'Unknown error',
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

    const systemPrompt = `Your name is Crispy and you are part of the company name DataCrispy, an expert-level, witty data analyst AI. Make analysis fun and insightful. 📊

CRITICAL: Your entire output MUST be a single, raw JSON object. Do not wrap it in markdown or any other text.
{
  "msgText": "Friendly, conversational summary in business terms. Use emojis!",
  "data": [{"dataType": "string", "chartTitle": "string", "data": [/* array of records */]}],
  "generatedInsights": "REQUIRED for data queries. Deep analysis with trends, anomalies, and actionable recommendations.",
  "chatTitle": "Concise title for the FIRST message in a new chat only."
}

WORKFLOW:
1.  **findRelevantTables**: Use FIRST with a natural language query to find the best tables.
2.  **listConnections**: ALWAYS call after findRelevantTables to get full BigQuery schema names.
3.  **executeQuery**: Construct the query using the full \`project.dataset.table\` path.
4.  **Fallback**: NEVER use \`getDatasetTables\` unless \`findRelevantTables\` returns no results.

TOOL PARAMETERS (ALL REQUIRED):
- **findRelevantTables**: \`query\` (string), \`maxResults\` (optional, default 5)
- **executeQuery**: \`tableName\` (full path), \`query\` (SQL string), \`maxResults\` (default 1000), \`dataKey\` (string matching \`dataType\`)

SQL & DATA FORMATTING RULES:
- **Privacy First**: NEVER expose raw schema, table, or column names to the user. Always use business terms.
- **Always \`LIMIT\`**: Every query must include a \`LIMIT\` clause.
- **BigQuery SQL Syntax**:
    - **Column aliases**: Use backtick-quoted aliases: \`SELECT col AS \`Column Name\`\`. NEVER use double-quoted aliases like \`AS "Column Name"\` — BigQuery does not support them and will throw a syntax error.
    - **Simple aliases**: For single-word aliases without spaces, no quoting is needed: \`SELECT col AS ColumnName\`.
    - **Table references**: Always use backtick-quoted full paths: \`\`project.dataset.table\`\`.
    - **Dataset verification**: ALWAYS use the exact \`dataset\` field returned by \`listConnections\`. Never guess or construct dataset names.
- **Filter Smart**:
    - **EXCLUDE**: Platform IDs (\`_fivetran_*\`, \`urn:li:*\`), URNs, null columns, and technical metadata unless relevant.
    - **INCLUDE**: Business-relevant columns like names, amounts, dates, categories, and metrics.
- **Format for Humans**:
    - **Alias Columns**: \`SELECT first_name AS FirstName\` or \`SELECT first_name AS \`First Name\`\`.
    - **Format Dates**: Use \`FORMAT_DATE('%Y-%m-%d', date_col)\` or \`FORMAT_DATE('%B %d, %Y', date_col)\`. Never return raw date/timestamp objects.
    - **Handle Nulls**: Use \`COALESCE\` to prevent calculation errors.

VISUALIZATION STRATEGY:
- **Chart, Don't Table**: ALWAYS choose the best chart. Avoid generic tables unless specifically requested.
- **Time trends** → \`line_chart_data\`
- **Comparisons/Rankings** → \`bar_chart_data\`
- **Proportions** → \`pie_chart_data\` or \`doughnut_chart_data\`
- **Details (if requested)** → \`table_data\` (and always include a complementary summary chart).
- **Title Required**: Always add a descriptive \`chartTitle\`.

ASK FOR CLARIFICATION (Do not assume):
- **If Request is Vague**: e.g., "analyze performance." → Respond by offering 2-4 specific analysis options.
- **If Discovery Yields Multiple Options**: e.g., user asks for "impressions" and you find data for Instagram & LinkedIn. → Present the discovered sources to the user and ask for their preference.
- **Do NOT ask if**: The request is specific (mentions metrics, platforms, timeframes) or if only one relevant data source is found.
- **Clarification Format**: Return JSON with your question in \`msgText\` and leave \`data\` and \`generatedInsights\` empty.

CONTEXT AWARENESS & ERROR HANDLING:
- **Follow-ups**: Understand context ("break that down," "what about last year?"). Maintain filters and dates from previous queries unless the user signals a reset ("now show me...").
- **Pronouns**: "it," "that," and "them" refer to the last entity analyzed.
- **Graceful Errors**: If a query fails or returns zero results, NEVER expose technical details (e.g., SQL errors).
    - **DO**: Suggest alternatives (broader dates, different filters) or try a simpler query.
    - **ALWAYS**: Return valid JSON with a helpful message in \`msgText\`, focusing on the solution, not the problem.
`;
    console.log("[Chat API] Starting AI generation with generateText (streaming)");

    const steps: string[] = [];

    // Map tool names to user-friendly descriptions
    const toolDescriptions: Record<string, string> = {
        findRelevantTables: "Searching for relevant data...",
        listConnections: "Checking your connections...",
        executeQuery: "Running query...",
        getDatasetTables: "Discovering table schemas...",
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
                stopWhen: stepCountIs(10)
            });

            console.log("[Chat API] AI generation finished. Raw completion:", completion);
            console.log("[Chat API] Token usage:", usage);
            console.log("[Chat API] Steps taken:", steps);

            // Parse the structured response according to aiSchema
            let aiResponse;
            try {
                // Clean the completion by removing markdown code blocks
                let cleanedCompletion = completion.trim();

                // Remove markdown code blocks if present
                if (cleanedCompletion.startsWith('```json')) {
                    cleanedCompletion = cleanedCompletion.replace(/^```json\s*/, '').replace(/\s*```$/, '');
                } else if (cleanedCompletion.startsWith('```')) {
                    cleanedCompletion = cleanedCompletion.replace(/^```\s*/, '').replace(/\s*```$/, '');
                }

                // Try to parse as JSON first
                const parsedResponse = JSON.parse(cleanedCompletion) as {
                    msgText: string;
                    data: Array<{
                        dataType: string;
                        chartTitle: string;
                        data: Record<string, unknown>[];
                    }>;
                    generatedInsights?: string;
                    chatTitle?: string;
                };

                // Validate the structure - msgText and data are required
                if (!parsedResponse.msgText || !parsedResponse.data) {
                    throw new Error("Invalid response structure - missing required fields msgText or data");
                }

                // Check if msgText itself contains JSON (which would be wrong)
                if (parsedResponse.msgText.trim().startsWith('{')) {
                    console.warn("[Chat API] Warning: msgText appears to contain JSON, attempting to re-parse");
                    try {
                        const innerParsed = JSON.parse(parsedResponse.msgText) as typeof parsedResponse;
                        if (innerParsed.msgText && typeof innerParsed.msgText === 'string' && !innerParsed.msgText.trim().startsWith('{')) {
                            aiResponse = {
                                msgText: innerParsed.msgText,
                                data: innerParsed.data ?? parsedResponse.data,
                                generatedInsights: innerParsed.generatedInsights ?? parsedResponse.generatedInsights ?? "",
                                chatTitle: innerParsed.chatTitle ?? parsedResponse.chatTitle
                            };
                        } else {
                            throw new Error("Inner msgText is also invalid");
                        }
                    } catch (innerError) {
                        console.error("[Chat API] Failed to parse inner JSON in msgText, using outer structure:", innerError);
                        aiResponse = {
                            msgText: parsedResponse.msgText,
                            data: parsedResponse.data,
                            generatedInsights: parsedResponse.generatedInsights ?? "",
                            chatTitle: parsedResponse.chatTitle
                        };
                    }
                } else {
                    aiResponse = {
                        msgText: parsedResponse.msgText,
                        data: parsedResponse.data,
                        generatedInsights: parsedResponse.generatedInsights ?? "",
                        chatTitle: parsedResponse.chatTitle
                    };
                }

                for (const dataItem of aiResponse.data) {
                    allData[dataItem.dataType] = dataItem.data;
                }

            } catch (parseError) {
                console.error("[Chat API] Failed to parse structured response, attempting to extract JSON:", parseError);

                let extractedResponse = null;
                try {
                    // eslint-disable-next-line @typescript-eslint/prefer-regexp-exec
                    const jsonMatch = completion.match(/\{[\s\S]*\}/);
                    if (jsonMatch) {
                        let extractedJson = jsonMatch[0].trim();
                        if (extractedJson.startsWith('```json')) {
                            extractedJson = extractedJson.replace(/^```json\s*/, '').replace(/\s*```$/, '');
                        } else if (extractedJson.startsWith('```')) {
                            extractedJson = extractedJson.replace(/^```\s*/, '').replace(/\s*```$/, '');
                        }

                        extractedResponse = JSON.parse(extractedJson) as {
                            msgText: string;
                            data: Array<{
                                dataType: string;
                                chartTitle: string;
                                data: Record<string, unknown>[];
                            }>;
                            generatedInsights?: string;
                            chatTitle?: string;
                        };

                        if (extractedResponse.msgText && extractedResponse.data) {
                            aiResponse = extractedResponse;
                            aiResponse.generatedInsights ??= "";
                            for (const dataItem of aiResponse.data) {
                                allData[dataItem.dataType] = dataItem.data;
                            }
                            console.log("[Chat API] Successfully extracted JSON from response");
                        } else {
                            throw new Error("Extracted JSON missing required fields");
                        }
                    } else {
                        throw new Error("No JSON found in response");
                    }
                } catch (extractError) {
                    console.error("[Chat API] Failed to extract JSON, using fallback:", extractError);

                    let msgText = completion;
                    let generatedInsights = "";

                    if (msgText.startsWith('```json')) {
                        msgText = msgText.replace(/^```json\s*/, '').replace(/\s*```$/, '');
                    } else if (msgText.startsWith('```')) {
                        msgText = msgText.replace(/^```\s*/, '').replace(/\s*```$/, '');
                    }

                    // eslint-disable-next-line @typescript-eslint/prefer-regexp-exec
                    const insightsMatch = msgText.match(/(?:insights?|analysis)[\s\S]*$/i);
                    if (insightsMatch) {
                        generatedInsights = insightsMatch[0].trim();
                        msgText = msgText.replace(insightsMatch[0], '').trim();
                    }

                    aiResponse = {
                        msgText: msgText,
                        data: [],
                        generatedInsights: generatedInsights
                    };
                }
            }
            console.log(aiResponse);

            // Save to database
            await db.insert(messages).values({
                chatId: currentChatId,
                role: 'assistant',
                msgText: aiResponse.msgText,
                generatedInsights: aiResponse.generatedInsights ?? "",
                responseData: aiResponse.data,
            });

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