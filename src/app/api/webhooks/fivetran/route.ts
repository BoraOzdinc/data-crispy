import { eq } from "drizzle-orm";
import { type NextRequest, NextResponse } from "next/server";
import { db } from "~/server/db";
import { connections } from "~/server/db/schema";

interface FivetranWebhookPayload {
    event: string;
    created: string;
    connector_type: string;
    connector_id: string;
    connector_name: string;
    sync_id: string;
    destination_group_id: string;
    secret: string;
    data: {
        status: string;
    };
}

// Background processing function to update connection status
async function processWebhookInBackground(
    connectorId: string,
    syncStatus: string
) {
    try {
        console.log(`Background processing for connector: ${connectorId}`);
        console.log(`Sync status: ${syncStatus}`);

        // Find the connection by Fivetran connector ID
        const connection = await db.query.connections.findFirst({
            where: eq(connections.fivetranConnectionId, connectorId),
        });

        if (!connection) {
            console.error(`Connection not found for connector ID: ${connectorId}`);
            return;
        }

        // Fetch updated status from Fivetran API
        const apiKey = process.env.FIVETRAN_API_KEY!;
        const apiSecret = process.env.FIVETRAN_API_SECRET!;

        const response = await fetch(
            `https://api.fivetran.com/v1/connections/${connectorId}`,
            {
                headers: {
                    Authorization: `Basic ${Buffer.from(`${apiKey}:${apiSecret}`).toString("base64")}`,
                },
            }
        );

        if (!response.ok) {
            console.error(`Failed to fetch connector status: ${response.statusText}`);
            return;
        }

        const data = (await response.json()) as {
            data: {
                succeeded_at: string;
                failed_at?: string;
                status: {
                    setup_state: string;
                    sync_state: string;
                    update_state: string;
                    schema_status?: string;
                };
            };
        };

        // Update the connection status in the database
        await db
            .update(connections)
            .set({
                setupState: data.data.status.setup_state,
                syncState: data.data.status.sync_state,
                updateState: data.data.status.update_state,
                schemaStatus: data.data.status.schema_status,
                succeededAt: data.data.succeeded_at
                    ? new Date(data.data.succeeded_at)
                    : null,
            })
            .where(eq(connections.fivetranConnectionId, connectorId));

        console.log(`Successfully updated connection status for: ${connectorId}`);
    } catch (error) {
        console.error("Error in background processing:", error);
    }
}

export async function POST(request: NextRequest) {
    try {
        const payload = (await request.json()) as FivetranWebhookPayload;
        // Only process sync_end events
        if (payload.event === "test_event") {
            console.log(`test event detected: ${payload.event}`);
            return NextResponse.json(
                { message: "Event type not processed" },
                { status: 200 }
            );
        }
        // Verify the webhook secret
        const webhookSecret = process.env.FIVETRAN_WEBHOOK_SECRET;
        console.log(payload);

        /* if (webhookSecret && payload.secret !== webhookSecret) {
            console.error("Invalid webhook secret");
            return NextResponse.json(
                { error: "Unauthorized" },
                { status: 401 }
            );
        } */

        // Only process sync_end events
        if (payload.event !== "sync_end") {
            console.log(`Ignoring event type: ${payload.event}`);
            return NextResponse.json(
                { message: "Event type not processed" },
                { status: 200 }
            );
        }

        // Immediately respond with 200 to avoid timeout
        // Process the webhook in the background
        processWebhookInBackground(
            payload.connector_id,
            payload.data.status
        ).catch((error) => {
            console.error("Background processing failed:", error);
        });

        console.log(`Accepted sync_end event for connector: ${payload.connector_id}`);

        return NextResponse.json(
            {
                message: "Webhook received and processing in background",
                connector_id: payload.connector_id,
            },
            { status: 200 }
        );
    } catch (error) {
        console.error("Error processing Fivetran webhook:", error);
        return NextResponse.json(
            { error: "Internal server error" },
            { status: 500 }
        );
    }
}

// Handle GET requests (for webhook verification)
export async function GET() {
    return NextResponse.json(
        { message: "Fivetran webhook endpoint is active" },
        { status: 200 }
    );
}
