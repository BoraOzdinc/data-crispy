import { google } from "@ai-sdk/google";
import { BigQuery } from "@google-cloud/bigquery";
import { embed, generateObject } from "ai";
import { eq } from "drizzle-orm";
import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { env } from "~/env";
import { db } from "~/server/db";
import { connections, schemaSummaryJobs, sources, sourceTables } from "~/server/db/schema";

// BigQuery credentials interface
interface GoogleCredentials {
    type: string;
    project_id: string;
    private_key_id: string;
    private_key: string;
    client_email: string;
    client_id: string;
    auth_uri: string;
    token_uri: string;
    auth_provider_x509_cert_url: string;
    client_x509_cert_url: string;
    universe_domain: string;
}

const credentials = env.GOOGLE_CREDENTIALS
    ? JSON.parse(Buffer.from(env.GOOGLE_CREDENTIALS, 'base64').toString()) as GoogleCredentials
    : undefined;
const projectId = env.GOOGLE_CLOUD_PROJECT_ID;

/**
 * Generate AI summaries and embeddings for all tables in a BigQuery schema
 */
async function generateSchemaEmbeddings(
    schemaName: string,
    sourceType: string,
    serviceName: string
): Promise<void> {
    console.log(`[Schema AI] Starting schema embedding generation for ${sourceType} (${serviceName})`);

    let jobId: string | undefined;

    try {
        // Initialize BigQuery client
        const bigquery = new BigQuery({
            projectId,
            credentials
        });

        // Check if source already exists
        let source = await db.query.sources.findFirst({
            where: eq(sources.fivetranServiceName, serviceName),
        });

        // ✅ If source already exists, skip the workflow
        if (source) {
            console.log(`[Schema AI] Source ${serviceName} already exists (ID: ${source.id}). Skipping embedding generation.`);
            return;
        }

        // Create new source record
        console.log(`[Schema AI] Creating new source record for ${sourceType}`);
        const [newSource] = await db.insert(sources).values({
            fivetranServiceName: serviceName,  // ✅ Use actual connection ID
            lastSyncedAt: new Date(),
        }).returning();
        source = newSource!;

        // ✅ Create summary job record AFTER source exists
        try {
            const [job] = await db.insert(schemaSummaryJobs).values({
                sourceId: source.id, // Now we have the actual source ID
                status: "running",
                message: `Starting schema analysis for ${sourceType}`,
            }).returning();
            jobId = job?.id;
            console.log(`[Schema AI] Created summary job ${jobId}`);
        } catch (error) {
            console.error("[Schema AI] Failed to create summary job:", error);
        }

        // Get all tables in the schema
        const tablesQuery = `
            SELECT table_name
            FROM \`${projectId}.${schemaName}.INFORMATION_SCHEMA.TABLES\`
            WHERE table_type = 'BASE TABLE'
            ORDER BY table_name;
        `;

        const [tables] = await bigquery.query({ query: tablesQuery });
        console.log(`[Schema AI] Found ${tables.length} tables in schema ${schemaName}`);

        if (tables.length === 0) {
            console.log(`[Schema AI] No tables found in schema ${schemaName}, skipping embedding generation`);
            if (jobId) {
                await db.update(schemaSummaryJobs)
                    .set({
                        status: "success",
                        finishedAt: new Date(),
                        message: "No tables found in schema"
                    })
                    .where(eq(schemaSummaryJobs.id, jobId));
            }
            return;
        }

        // Process each table
        let processedCount = 0;
        for (const tableRow of tables) {
            const tableName = (tableRow as { table_name: string }).table_name;
            console.log(`[Schema AI] Processing table ${tableName} (${processedCount + 1}/${tables.length})`);

            try {
                // Get table schema (columns info)
                const schemaQuery = `
                    SELECT column_name, data_type, is_nullable
                    FROM \`${projectId}.${schemaName}.INFORMATION_SCHEMA.COLUMNS\`
                    WHERE table_name = @tableName
                    ORDER BY ordinal_position;
                `;

                const [columns] = await bigquery.query({
                    query: schemaQuery,
                    params: { tableName },
                });

                // Get sample data (first 3 rows) to help with summary
                const sampleQuery = `
                    SELECT *
                    FROM \`${projectId}.${schemaName}.${tableName}\`
                    LIMIT 3;
                `;

                const [sampleRows] = await bigquery.query({ query: sampleQuery });

                // Prepare schema for AI
                // Define column type for BigQuery results
                type ColumnInfo = {
                    column_name: string;
                    data_type: string;
                    is_nullable: string;
                };

                const schemaInfo = {
                    tableName,
                    fullTableName: `${projectId}.${schemaName}.${tableName}`,
                    sourceType,
                    columns: columns.map((col) => {
                        const typedCol = col as ColumnInfo;
                        return {
                            name: typedCol.column_name,
                            type: typedCol.data_type,
                            nullable: typedCol.is_nullable === "YES"
                        };
                    }),
                    sampleData: sampleRows.slice(0, 2), // Only use first 2 rows to save tokens
                };

                // Generate AI summary and structure using generateObject
                const summarySchema = z.object({
                    summary: z.string().describe("A concise 2-3 sentence description of what this table contains and its purpose in the data model"),
                    businessContext: z.string().describe("What business questions this table can help answer"),
                    keyColumns: z.array(z.string()).describe("List of the most important columns for analysis"),
                    relationships: z.string().optional().describe("Likely relationships with other tables in the schema"),
                });

                console.log(`[Schema AI] Generating AI summary for ${tableName}`);
                const { object: tableSummary } = await generateObject({
                    model: google("gemini-2.5-flash"),
                    schema: summarySchema,
                    prompt: `You are a data analyst examining a ${sourceType} data source. 
Analyze this table and provide a concise, business-friendly summary.

Table: ${tableName}
Source Type: ${sourceType}
Columns: ${JSON.stringify(schemaInfo.columns, null, 2)}
Sample Data: ${JSON.stringify(schemaInfo.sampleData, null, 2)}

Provide a clear summary that would help someone understand what data is in this table and how it might be used for analysis.`,
                });

                // Create the full summary text for embedding
                const fullSummaryText = `
Table: ${tableName}
Source: ${sourceType}
Summary: ${tableSummary.summary}
Business Context: ${tableSummary.businessContext}
Key Columns: ${tableSummary.keyColumns.join(", ")}
${tableSummary.relationships ? `Relationships: ${tableSummary.relationships}` : ""}
Columns: ${schemaInfo.columns.map(c => `${c.name} (${c.type})`).join(", ")}
                `.trim();

                console.log(`[Schema AI] Generating embedding for ${tableName}`);
                // Generate embedding using text-embedding-004 model
                const { embedding } = await embed({
                    model: google.textEmbeddingModel("text-embedding-004"),
                    value: fullSummaryText,
                    providerOptions: { google: { dimensions: 1536 } }
                });

                // Check if table record exists
                const existingTable = await db.query.sourceTables.findFirst({
                    where: (table, { and, eq }) => and(
                        eq(table.sourceId, source.id),
                        eq(table.tableName, tableName)
                    ),
                });

                if (existingTable) {
                    // Update existing record
                    await db.update(sourceTables)
                        .set({
                            rawSchema: schemaInfo.columns,
                            summary: fullSummaryText,
                            embedding: embedding,
                            tokenCount: fullSummaryText.split(/\s+/).length,
                            updatedAt: new Date(),
                        })
                        .where(eq(sourceTables.id, existingTable.id));
                    console.log(`[Schema AI] Updated existing table record for ${tableName}`);
                } else {
                    // Insert new record
                    await db.insert(sourceTables).values({
                        sourceId: source.id,
                        tableName: tableName,
                        rawSchema: schemaInfo.columns,
                        summary: fullSummaryText,
                        embedding: embedding,
                        tokenCount: fullSummaryText.split(/\s+/).length,
                    });
                    console.log(`[Schema AI] Created new table record for ${tableName}`);
                }

                processedCount++;
            } catch (tableError) {
                console.error(`[Schema AI] Error processing table ${tableName}:`, tableError);
                // Continue with next table instead of failing completely
            }
        }

        // Update source with last summarized timestamp
        await db.update(sources)
            .set({ lastSummarizedAt: new Date() })
            .where(eq(sources.id, source.id));

        // Mark job as complete
        if (jobId) {
            await db.update(schemaSummaryJobs)
                .set({
                    status: "success",
                    finishedAt: new Date(),
                    message: `Successfully processed ${processedCount}/${tables.length} tables`,
                })
                .where(eq(schemaSummaryJobs.id, jobId));
        }

        console.log(`[Schema AI] Successfully generated embeddings for ${processedCount} tables in ${schemaName}`);
    } catch (error) {
        console.error(`[Schema AI] Error generating schema embeddings for ${schemaName}:`, error);

        // Mark job as failed
        if (jobId) {
            await db.update(schemaSummaryJobs)
                .set({
                    status: "failed",
                    finishedAt: new Date(),
                    message: error instanceof Error ? error.message : "Unknown error",
                })
                .where(eq(schemaSummaryJobs.id, jobId));
        }

        throw error;
    }
}

export async function POST(request: NextRequest) {
    const startTime = Date.now();

    try {
        console.log("Webhook received, parsing payload...");

        let payload: unknown;
        try {
            payload = await request.json();
            console.log("Raw payload received:", JSON.stringify(payload, null, 2));
        } catch (parseError) {
            console.error("Failed to parse JSON payload:", parseError);
            return NextResponse.json(
                { error: "Invalid JSON payload" },
                { status: 400 }
            );
        }

        // Ensure payload is not null/undefined
        if (payload === null || payload === undefined) {
            console.error("Payload is null or undefined");
            return NextResponse.json(
                { error: "Payload cannot be null or undefined" },
                { status: 400 }
            );
        }

        const webhookData = payload as {
            event: string;
            connector_id?: string;
            connector_type?: string;
            [key: string]: unknown;
        };

        if (webhookData.event !== "sync_end") {
            console.log(`Ignoring event type: ${webhookData.event}`);
            return NextResponse.json({ message: "Event type not processed" }, { status: 200 });
        }

        if (!webhookData.connector_id) {
            console.error("connector_id is required for sync_end events");
            return NextResponse.json({ error: "connector_id is required for sync_end events" }, { status: 400 });
        }

        const connectorType = webhookData.connector_type ?? "unknown";

        const connection = await db.query.connections.findFirst({
            where: eq(connections.fivetranConnectionId, webhookData.connector_id),
        });

        if (!connection) {
            console.error(`Connection not found for connector ID: ${webhookData.connector_id}`);
            return NextResponse.json({ error: `Connection not found for connector ID: ${webhookData.connector_id}` }, { status: 404 });
        }

        const apiKey = process.env.FIVETRAN_API_KEY!;
        const apiSecret = process.env.FIVETRAN_API_SECRET!;

        const statusResponse = await fetch(
            `https://api.fivetran.com/v1/connections/${connection.fivetranConnectionId}`,
            {
                headers: {
                    'Authorization': `Basic ${Buffer.from(`${apiKey}:${apiSecret}`).toString('base64')}`,
                },
            }
        );

        if (!statusResponse.ok) {
            const errorData = await statusResponse.json() as { message?: string };
            throw new Error(`Failed to fetch status: ${errorData.message ?? statusResponse.statusText}`);
        }

        const statusData = await statusResponse.json() as {
            data: {
                succeeded_at: string;
                status: {
                    setup_state: string;
                    sync_state: string;
                    update_state: string;
                    schema_status?: string;
                };
            };
        };

        // Update connection status first (fast operation)
        await db.update(connections)
            .set({
                setupState: statusData.data.status.setup_state,
                syncState: statusData.data.status.sync_state,
                updateState: statusData.data.status.update_state,
                schemaStatus: statusData.data.status.schema_status,
                succeededAt: statusData.data.succeeded_at ? new Date(statusData.data.succeeded_at) : null,
            })
            .where(eq(connections.id, connection.id));

        const executionTime = Date.now() - startTime;
        console.log(`Webhook processed successfully in ${executionTime}ms`);

        // ✅ Start AI workflow asynchronously AFTER responding to Fivetran
        // This ensures Fivetran gets a response within 10 seconds
        // The embedding generation will continue in the background
        console.log(`[Webhook] Triggering async schema embedding generation for ${connection.schemaName} (${connectorType})`);
        generateSchemaEmbeddings(
            connection.schemaName,  // ✅ BigQuery schema name
            connectorType,          // ✅ Source type (e.g., "linkedin")
            connection.fivetranConnectionId  // ✅ Actual Fivetran connection ID
        )
            .then(() => {
                console.log(`[Webhook] Successfully completed schema embeddings for ${connection.schemaName}`);
            })
            .catch((embeddingError) => {
                // Log the error but don't fail the webhook - embeddings are not critical
                console.error(`[Webhook] Failed to generate schema embeddings (non-critical):`, embeddingError);
            });

        // Return success immediately to Fivetran (within 10 seconds)
        return NextResponse.json({ success: true, message: "Status updated successfully" }, { status: 200 });
    } catch (error) {
        const executionTime = Date.now() - startTime;
        console.error(`Error processing Fivetran webhook after ${executionTime}ms:`, error);

        // Return appropriate error status
        if (error instanceof Error && error.message.includes("Connection not found")) {
            return NextResponse.json(
                { error: "Connection not found" },
                { status: 404 }
            );
        }

        // Check for timeout or other Vercel-specific errors
        if (error instanceof Error && error.message.includes("timeout")) {
            console.error("Webhook timeout detected");
            return NextResponse.json(
                { error: "Request timeout" },
                { status: 408 }
            );
        }

        return NextResponse.json(
            { error: "Internal server error" },
            { status: 500 }
        );
    }
}

// Handle GET requests (for webhook verification)
export async function GET() {
    return NextResponse.json({
        message: "Fivetran webhook endpoint is active",
        timestamp: new Date().toISOString(),
    }, { status: 200 });
}