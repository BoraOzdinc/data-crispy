import { eq } from "drizzle-orm";
import { type NextRequest, NextResponse } from "next/server";
import { db } from "~/server/db";
import { connections } from "~/server/db/schema";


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

        // ✅ Trigger embedding generation asynchronously via separate endpoint
        // This allows us to return response to Fivetran within 10 seconds
        console.log(`[Webhook] Triggering async schema embedding generation for ${connection.schemaName} (${connectorType})`);

        // Get the base URL for the API call
        const baseUrl = process.env.NEXTAUTH_URL
            ? `${process.env.NEXTAUTH_URL}`
            : request.nextUrl.origin;
        console.log(`[Webhook] Base URL: ${baseUrl}`);

        // Use waitUntil to ensure the fetch completes even after response is sent
        // This is the proper Vercel pattern for background tasks
        const embeddingPromise = fetch(`${baseUrl}/api/embeddings/generate`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                schemaName: connection.schemaName,
                sourceType: connectorType,
                serviceName: connection.fivetranConnectionId,
                maxTables: 50,
            }),
        })
            .then(async (res) => {
                if (!res.ok) {
                    const errorText = await res.text();
                    console.error(`[Webhook] Embedding generation failed with status ${res.status}:`, errorText);
                } else {
                    console.log(`[Webhook] Embedding generation request accepted`);
                }
            })
            .catch((error) => {
                console.error(`[Webhook] Failed to trigger embedding generation:`, error);
            });

        // Tell Vercel to wait for this promise to complete before terminating the function
        if ('waitUntil' in request) {
            (request as unknown as { waitUntil: (promise: Promise<unknown>) => void }).waitUntil(embeddingPromise);
        }

        console.log(`[Webhook] Embedding generation triggered, returning response to Fivetran`);

        // Return success immediately to Fivetran (within 10 seconds)
        return NextResponse.json({ success: true, message: "Status updated and embeddings queued" }, { status: 200 });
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