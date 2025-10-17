import { google } from "@ai-sdk/google";
import { BigQuery } from "@google-cloud/bigquery";
import { embed, generateObject } from "ai";
import { eq } from "drizzle-orm";
import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { env } from "~/env";
import { db } from "~/server/db";
import { schemaSummaryJobs, sources, sourceTables } from "~/server/db/schema";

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
 * @param schemaName - BigQuery schema name
 * @param sourceType - Source type (e.g., "linkedin", "posthog")
 * @param serviceName - Fivetran service name
 * @param maxTables - Maximum number of tables to process (default: 50, for timeout safety)
 */
async function generateSchemaEmbeddings(
    schemaName: string,
    sourceType: string,
    serviceName: string,
    maxTables = 50
): Promise<void> {
    console.log(`[Schema AI] Starting schema embedding generation for ${sourceType} (${serviceName}), max ${maxTables} tables`);

    let jobId: string | undefined;

    try {
        // Initialize BigQuery client
        const bigquery = new BigQuery({
            projectId,
            credentials
        });

        // Check if parent source exists (for job tracking purposes)
        let parentSource = await db.query.sources.findFirst({
            where: eq(sources.fivetranServiceName, sourceType),
        });

        // Create parent source record if it doesn't exist (for job tracking)
        if (!parentSource) {
            console.log(`[Schema AI] Creating parent source record for ${sourceType}`);
            const [newSource] = await db.insert(sources).values({
                fivetranServiceName: sourceType,
                lastSyncedAt: new Date(),
            }).returning();
            parentSource = newSource!;
        } else {
            console.log(`[Schema AI] Parent source ${sourceType} exists, will process individual tables`);
        }

        // ✅ Create summary job record for tracking
        try {
            const [job] = await db.insert(schemaSummaryJobs).values({
                sourceId: parentSource.id,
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

        // Get existing source tables for this source
        const existingSourceTables = await db.query.sourceTables.findMany({
            where: eq(sourceTables.sourceId, parentSource.id),
        });
        const existingTableNames = new Set(existingSourceTables.map(st => st.tableName));
        console.log(`[Schema AI] Found ${existingSourceTables.length} existing tables for source ${sourceType}`);

        // Filter to only process missing tables
        const allTableNames = tables.map(t => (t as { table_name: string }).table_name);
        const missingTables = allTableNames.filter(name => !existingTableNames.has(name));
        
        console.log(`[Schema AI] Total tables in schema: ${allTableNames.length}`);
        console.log(`[Schema AI] Existing tables in DB: ${existingTableNames.size}`);
        console.log(`[Schema AI] Missing tables to process: ${missingTables.length}`);

        if (missingTables.length === 0) {
            console.log(`[Schema AI] All tables already exist in DB for source ${sourceType}, skipping embedding generation`);
            if (jobId) {
                await db.update(schemaSummaryJobs)
                    .set({
                        status: "success",
                        finishedAt: new Date(),
                        message: "All tables already exist in database"
                    })
                    .where(eq(schemaSummaryJobs.id, jobId));
            }
            return;
        }

        // Limit to maxTables to avoid timeout issues
        const tablesToProcess = missingTables.slice(0, maxTables);
        if (missingTables.length > maxTables) {
            console.log(`[Schema AI] WARNING: Found ${missingTables.length} missing tables, but will only process first ${maxTables} due to timeout constraints`);
        }

        let processedCount = 0;
        for (const tableName of tablesToProcess) {
            console.log(`[Schema AI] Processing table ${tableName} (${processedCount + 1}/${tablesToProcess.length})`);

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
                    sourceType, // Use the parent source type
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
                        eq(table.sourceId, parentSource.id),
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
                        sourceId: parentSource.id,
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

        // Update parent source with last summarized timestamp
        await db.update(sources)
            .set({ lastSummarizedAt: new Date() })
            .where(eq(sources.id, parentSource.id));

        // Mark job as complete
        const totalTablesInSchema = allTableNames.length;
        const existingCount = existingTableNames.size;
        const missingCount = missingTables.length;
        
        const successMessage = missingTables.length > maxTables
            ? `Processed ${processedCount}/${tablesToProcess.length} missing tables (${missingCount} missing total, ${existingCount} already existed, limited by maxTables)`
            : `Successfully processed ${processedCount}/${missingCount} missing tables (${existingCount} already existed, ${totalTablesInSchema} total)`;

        if (jobId) {
            await db.update(schemaSummaryJobs)
                .set({
                    status: "success",
                    finishedAt: new Date(),
                    message: successMessage,
                })
                .where(eq(schemaSummaryJobs.id, jobId));
        }

        console.log(`[Schema AI] ${successMessage} in ${schemaName}`);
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
    try {
        console.log("[Embeddings API] Received embedding generation request");

        const body = await request.json() as {
            schemaName: string;
            sourceType: string;
            serviceName: string;
            maxTables?: number;
        };

        const { schemaName, sourceType, serviceName, maxTables } = body;

        if (!schemaName || !sourceType || !serviceName) {
            return NextResponse.json(
                { error: "schemaName, sourceType, and serviceName are required" },
                { status: 400 }
            );
        }

        console.log(`[Embeddings API] Starting embedding generation for ${schemaName} (${sourceType})`);

        // Run the embedding generation
        await generateSchemaEmbeddings(schemaName, sourceType, serviceName, maxTables);

        return NextResponse.json({
            success: true,
            message: "Schema embeddings generated successfully"
        }, { status: 200 });
    } catch (error) {
        console.error("[Embeddings API] Error generating embeddings:", error);
        return NextResponse.json(
            {
                error: "Failed to generate embeddings",
                message: error instanceof Error ? error.message : "Unknown error"
            },
            { status: 500 }
        );
    }
}
