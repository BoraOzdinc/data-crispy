import crypto from "crypto";
import { eq } from "drizzle-orm";
import { type NextRequest, NextResponse } from "next/server";
import { db } from "~/server/db";
import { connections } from "~/server/db/schema";

/**
 * Fivetran webhook handler
 *
 * This webhook is called by Fivetran when sync events occur.
 * It updates the connection status and marks the connection for embedding processing
 * only when the sync actually succeeded.
 *
 * The actual embedding generation is handled by a separate cron job (/api/cron/process-embeddings)
 * to ensure reliability and avoid webhook timeouts.
 */

function verifyWebhookSignature(payload: string, signature: string | null, secret: string): boolean {
    if (!signature) return false;
    const hmac = crypto.createHmac("sha256", secret);
    hmac.update(payload);
    const expected = hmac.digest("hex");
    return crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
}

export async function POST(request: NextRequest) {
    const startTime = Date.now();

    try {
        console.log("[Fivetran Webhook] Received request");

        const rawBody = await request.text();

        // Validate webhook signature if secret is configured
        const webhookSecret = process.env.FIVETRAN_WEBHOOK_SECRET;
        if (webhookSecret) {
            const signature = request.headers.get("x-fivetran-signature") ?? request.headers.get("x-fivetran-signature-256");
            if (!verifyWebhookSignature(rawBody, signature, webhookSecret)) {
                console.error("[Fivetran Webhook] Invalid signature");
                return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
            }
            console.log("[Fivetran Webhook] Signature verified");
        }

        let payload: unknown;
        try {
            payload = JSON.parse(rawBody) as unknown;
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

        // Process supported event types
        const supportedEvents = ["sync_end", "sync_start", "connection_successful", "connection_failure", "pause_connector", "resume_connector", "delete_connector"];
        if (!supportedEvents.includes(webhookData.event)) {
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

        const apiKey = process.env.FIVETRAN_API_KEY!;
        const apiSecret = process.env.FIVETRAN_API_SECRET!;
        const authHeader = `Basic ${Buffer.from(`${apiKey}:${apiSecret}`).toString('base64')}`;

        const fivetranConnectionId = connection.fivetranConnectionId;

        // Helper to fetch latest status from Fivetran API
        async function fetchFivetranStatus() {
            const res = await fetch(
                `https://api.fivetran.com/v1/connections/${fivetranConnectionId}`,
                { headers: { Authorization: authHeader } }
            );
            if (!res.ok) {
                const errorData = await res.json() as { message?: string };
                throw new Error(`Failed to fetch status: ${errorData.message ?? res.statusText}`);
            }
            return (await res.json()) as {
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
        }

        switch (webhookData.event) {
            case "sync_start": {
                // Mark connection as actively syncing for real-time UI updates
                await db.update(connections)
                    .set({ syncState: "syncing" })
                    .where(eq(connections.id, connection.id));

                const executionTime = Date.now() - startTime;
                console.log(`[Fivetran Webhook] sync_start in ${executionTime}ms - Connection ${connection.id} marked as syncing`);
                return NextResponse.json({
                    success: true,
                    message: "Connection marked as syncing",
                    connectionId: connection.id,
                }, { status: 200 });
            }

            case "connection_successful": {
                // Connection setup completed - fetch full status from Fivetran
                try {
                    const statusData = await fetchFivetranStatus();
                    await db.update(connections)
                        .set({
                            setupState: statusData.data.status.setup_state,
                            syncState: statusData.data.status.sync_state,
                            updateState: statusData.data.status.update_state,
                            schemaStatus: statusData.data.status.schema_status,
                            succeededAt: statusData.data.succeeded_at ? new Date(statusData.data.succeeded_at) : null,
                        })
                        .where(eq(connections.id, connection.id));
                } catch {
                    // At minimum, mark as connected
                    await db.update(connections)
                        .set({ setupState: "connected" })
                        .where(eq(connections.id, connection.id));
                }

                const executionTime = Date.now() - startTime;
                console.log(`[Fivetran Webhook] connection_successful in ${executionTime}ms - Connection ${connection.id} setup completed`);
                return NextResponse.json({
                    success: true,
                    message: "Connection setup completed",
                    connectionId: connection.id,
                }, { status: 200 });
            }

            case "connection_failure": {
                // Connection test failed
                await db.update(connections)
                    .set({ setupState: "broken" })
                    .where(eq(connections.id, connection.id));

                const executionTime = Date.now() - startTime;
                console.log(`[Fivetran Webhook] connection_failure in ${executionTime}ms - Connection ${connection.id} marked as broken`);
                return NextResponse.json({
                    success: true,
                    message: "Connection marked as broken",
                    connectionId: connection.id,
                }, { status: 200 });
            }

            case "sync_end": {
                const statusData = await fetchFivetranStatus();

                // Determine if the sync actually succeeded
                const syncSucceeded =
                    statusData.data.status.update_state !== "error" &&
                    statusData.data.succeeded_at != null;

                // Always update connection status so the UI reflects reality
                const updateFields: Record<string, unknown> = {
                    setupState: statusData.data.status.setup_state,
                    syncState: statusData.data.status.sync_state,
                    updateState: statusData.data.status.update_state,
                    schemaStatus: statusData.data.status.schema_status,
                    succeededAt: statusData.data.succeeded_at ? new Date(statusData.data.succeeded_at) : null,
                };

                // Only queue for embedding processing if sync was successful
                if (syncSucceeded) {
                    updateFields.needsEmbedding = true;
                    updateFields.embeddingStatus = "pending";
                    updateFields.embeddingRetryCount = 0;
                }

                await db.update(connections)
                    .set(updateFields)
                    .where(eq(connections.id, connection.id));

                const executionTime = Date.now() - startTime;
                if (syncSucceeded) {
                    console.log(`[Fivetran Webhook] sync_end in ${executionTime}ms - Connection ${connection.id} marked for embedding`);
                } else {
                    console.log(`[Fivetran Webhook] sync_end in ${executionTime}ms - Connection ${connection.id} sync did not succeed (update_state: ${statusData.data.status.update_state}), skipping embedding`);
                }

                return NextResponse.json({
                    success: true,
                    message: syncSucceeded ? "Status updated, embedding queued for processing" : "Status updated, sync did not succeed",
                    connectionId: connection.id,
                    syncSucceeded,
                }, { status: 200 });
            }

            case "pause_connector": {
                // Connector was paused externally (e.g., from Fivetran dashboard)
                await db.update(connections)
                    .set({ syncState: "paused" })
                    .where(eq(connections.id, connection.id));

                const pauseTime = Date.now() - startTime;
                console.log(`[Fivetran Webhook] pause_connector in ${pauseTime}ms - Connection ${connection.id} marked as paused`);
                return NextResponse.json({
                    success: true,
                    message: "Connection marked as paused",
                    connectionId: connection.id,
                }, { status: 200 });
            }

            case "resume_connector": {
                // Connector was resumed - fetch latest status from Fivetran
                try {
                    const statusData = await fetchFivetranStatus();
                    await db.update(connections)
                        .set({
                            setupState: statusData.data.status.setup_state,
                            syncState: statusData.data.status.sync_state,
                            updateState: statusData.data.status.update_state,
                            schemaStatus: statusData.data.status.schema_status,
                            succeededAt: statusData.data.succeeded_at ? new Date(statusData.data.succeeded_at) : null,
                        })
                        .where(eq(connections.id, connection.id));
                } catch {
                    // At minimum, mark as scheduled (default active state)
                    await db.update(connections)
                        .set({ syncState: "scheduled" })
                        .where(eq(connections.id, connection.id));
                }

                const resumeTime = Date.now() - startTime;
                console.log(`[Fivetran Webhook] resume_connector in ${resumeTime}ms - Connection ${connection.id} resumed`);
                return NextResponse.json({
                    success: true,
                    message: "Connection resumed",
                    connectionId: connection.id,
                }, { status: 200 });
            }

            case "delete_connector": {
                // Connector was deleted externally from Fivetran dashboard
                // Remove the connection record from our database
                await db.delete(connections)
                    .where(eq(connections.id, connection.id));

                const deleteTime = Date.now() - startTime;
                console.log(`[Fivetran Webhook] delete_connector in ${deleteTime}ms - Connection ${connection.id} deleted from database`);
                return NextResponse.json({
                    success: true,
                    message: "Connection deleted from database",
                    connectionId: connection.id,
                }, { status: 200 });
            }

            default:
                return NextResponse.json({ message: "Event type not processed" }, { status: 200 });
        }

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
