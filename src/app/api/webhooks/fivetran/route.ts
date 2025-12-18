import { eq } from "drizzle-orm";
import { type NextRequest, NextResponse } from "next/server";
import { db } from "~/server/db";
import { connections } from "~/server/db/schema";

/**
 * Fivetran webhook handler
 * 
 * This webhook is called by Fivetran when sync events occur.
 * It updates the connection status and marks the connection for embedding processing.
 * 
 * The actual embedding generation is handled by a separate cron job (/api/cron/process-embeddings)
 * to ensure reliability and avoid webhook timeouts.
 */
export async function POST(request: NextRequest) {
    const startTime = Date.now();

    try {
        console.log("[Fivetran Webhook] Received request");

        let payload: unknown;
        try {
            payload = await request.json();
            console.log("[Fivetran Webhook] Payload:", JSON.stringify(payload, null, 2));
        } catch (parseError) {
            console.error("[Fivetran Webhook] Failed to parse JSON:", parseError);
            return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
        }

        if (payload === null || payload === undefined) {
            return NextResponse.json({ error: "Payload cannot be null" }, { status: 400 });
        }

        const webhookData = payload as {
            event: string;
            connector_id?: string;
            connector_type?: string;
            [key: string]: unknown;
        };

        // Only process sync_end events
        if (webhookData.event !== "sync_end") {
            console.log(`[Fivetran Webhook] Ignoring event: ${webhookData.event}`);
            return NextResponse.json({ message: "Event type not processed" }, { status: 200 });
        }

        if (!webhookData.connector_id) {
            return NextResponse.json({ error: "connector_id is required" }, { status: 400 });
        }

        // Find the connection in our database
        const connection = await db.query.connections.findFirst({
            where: eq(connections.fivetranConnectionId, webhookData.connector_id),
        });

        if (!connection) {
            console.error(`[Fivetran Webhook] Connection not found: ${webhookData.connector_id}`);
            return NextResponse.json({ error: "Connection not found" }, { status: 404 });
        }

        // Fetch latest status from Fivetran API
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

        // Update connection status AND mark for embedding processing
        await db.update(connections)
            .set({
                setupState: statusData.data.status.setup_state,
                syncState: statusData.data.status.sync_state,
                updateState: statusData.data.status.update_state,
                schemaStatus: statusData.data.status.schema_status,
                succeededAt: statusData.data.succeeded_at ? new Date(statusData.data.succeeded_at) : null,
                // Mark for embedding processing
                needsEmbedding: true,
                embeddingStatus: "pending",
            })
            .where(eq(connections.id, connection.id));

        const executionTime = Date.now() - startTime;
        console.log(`[Fivetran Webhook] Processed in ${executionTime}ms - Connection ${connection.id} marked for embedding`);

        return NextResponse.json({
            success: true,
            message: "Status updated, embedding queued for processing",
            connectionId: connection.id,
        }, { status: 200 });

    } catch (error) {
        const executionTime = Date.now() - startTime;
        console.error(`[Fivetran Webhook] Error after ${executionTime}ms:`, error);

        return NextResponse.json(
            { error: error instanceof Error ? error.message : "Internal server error" },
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