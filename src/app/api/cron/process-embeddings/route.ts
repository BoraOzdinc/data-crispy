import { and, eq, lt, or, sql } from "drizzle-orm";
import { type NextRequest, NextResponse } from "next/server";
import { db } from "~/server/db";
import { connections } from "~/server/db/schema";

const MAX_RETRY_COUNT = 3;

async function triggerEmbeddingGeneration(
    schemaName: string,
    sourceType: string,
    serviceName: string,
    baseUrl: string
): Promise<{ success: boolean; error?: string }> {
    try {
        const response = await fetch(`${baseUrl}/api/embeddings/generate`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                schemaName,
                sourceType,
                serviceName,
                maxTables: 50,
            }),
        });

        if (!response.ok) {
            const errorText = await response.text();
            return { success: false, error: errorText };
        }

        return { success: true };
    } catch (error) {
        return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
    }
}

/**
 * Cron endpoint for processing pending embeddings
 *
 * Runs every 5 minutes via Vercel Cron (configured in vercel.json).
 * Picks up connections with embeddingStatus "pending" or "failed" (with retry limit).
 */
export async function GET(request: NextRequest) {
    const startTime = Date.now();

    // Verify cron secret in production
    const authHeader = request.headers.get('authorization');
    const cronSecret = process.env.CRON_SECRET;

    if (cronSecret && authHeader !== `Bearer ${cronSecret}`) {
        console.log("[Cron] Unauthorized request");
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    try {
        console.log("[Cron] Starting embedding processing job");

        // Find connections that need embedding: pending OR failed with retries remaining
        const pendingConnections = await db.query.connections.findMany({
            where: and(
                eq(connections.needsEmbedding, true),
                or(
                    eq(connections.embeddingStatus, "pending"),
                    eq(connections.embeddingStatus, ""),
                    and(
                        eq(connections.embeddingStatus, "failed"),
                        lt(connections.embeddingRetryCount, MAX_RETRY_COUNT)
                    )
                )
            ),
        });

        if (pendingConnections.length === 0) {
            console.log("[Cron] No pending embeddings to process");
            return NextResponse.json({
                success: true,
                message: "No pending embeddings",
                processed: 0,
            }, { status: 200 });
        }

        console.log(`[Cron] Found ${pendingConnections.length} connections needing embeddings`);

        const baseUrl = process.env.NEXTAUTH_URL ?? request.nextUrl.origin;
        const results: { connectionId: string; success: boolean; error?: string }[] = [];

        // Process connections one at a time to avoid overwhelming the system
        for (const connection of pendingConnections) {
            const isRetry = connection.embeddingStatus === "failed";
            console.log(`[Cron] Processing connection ${connection.id} (${connection.serviceName})${isRetry ? ` [retry ${connection.embeddingRetryCount + 1}/${MAX_RETRY_COUNT}]` : ""}`);

            // Mark as processing
            await db.update(connections)
                .set({
                    embeddingStatus: "processing",
                })
                .where(eq(connections.id, connection.id));

            // Trigger embedding generation
            const result = await triggerEmbeddingGeneration(
                connection.schemaName,
                connection.serviceName,
                connection.fivetranConnectionId,
                baseUrl
            );

            if (result.success) {
                // Mark as completed, reset retry count
                await db.update(connections)
                    .set({
                        needsEmbedding: false,
                        embeddingStatus: "completed",
                        lastEmbeddingAt: new Date(),
                        embeddingError: null,
                        embeddingRetryCount: 0,
                    })
                    .where(eq(connections.id, connection.id));

                results.push({ connectionId: connection.id, success: true });
                console.log(`[Cron] Successfully processed ${connection.id}`);
            } else {
                // Mark as failed, increment retry count
                await db.update(connections)
                    .set({
                        embeddingStatus: "failed",
                        embeddingError: result.error,
                        embeddingRetryCount: sql`${connections.embeddingRetryCount} + 1`,
                    })
                    .where(eq(connections.id, connection.id));

                results.push({ connectionId: connection.id, success: false, error: result.error });
                console.error(`[Cron] Failed to process ${connection.id}:`, result.error);
            }
        }

        const executionTime = Date.now() - startTime;
        const successCount = results.filter(r => r.success).length;
        const failureCount = results.filter(r => !r.success).length;

        console.log(`[Cron] Completed in ${executionTime}ms - ${successCount} success, ${failureCount} failed`);

        return NextResponse.json({
            success: true,
            message: `Processed ${pendingConnections.length} connections`,
            processed: pendingConnections.length,
            successCount,
            failureCount,
            executionTimeMs: executionTime,
            results,
        }, { status: 200 });

    } catch (error) {
        const executionTime = Date.now() - startTime;
        console.error(`[Cron] Error after ${executionTime}ms:`, error);

        return NextResponse.json({
            success: false,
            error: error instanceof Error ? error.message : "Internal server error",
        }, { status: 500 });
    }
}

// Also support POST for manual triggering
export async function POST(request: NextRequest) {
    return GET(request);
}
