import { eq } from "drizzle-orm";
import { z } from "zod";
import {
    createCallerFactory,
    createTRPCRouter,
    publicProcedure,
} from "~/server/api/trpc";
import { connections } from "~/server/db/schema";
import { connectionsRouter } from "./connections";

const FivetranWebhookPayloadSchema = z.object({}).passthrough().refine(
    (data) => {
        return typeof data === 'object' && data !== null && 'event' in data && typeof data.event === 'string';
    },
    {
        message: "Payload must be an object with an 'event' string field"
    }
);

export const webhooksRouter = createTRPCRouter({
    fivetran: publicProcedure
        .input(FivetranWebhookPayloadSchema)
        .mutation(async ({ ctx, input: payload }) => {
            console.log("Received webhook payload:", JSON.stringify(payload, null, 2));

            // Cast payload to expected structure after validation
            const webhookData = payload as {
                event: string;
                connector_id?: string;
                [key: string]: unknown;
            };

            // Only process sync_end events
            if (webhookData.event === "test_event") {
                console.log(`test event detected: ${webhookData.event}`);
                return {
                    success: true,
                    message: "Event type not processed",
                };
            }

            // Only process sync_end events
            if (webhookData.event !== "sync_end") {
                console.log(`Ignoring event type: ${webhookData.event}`);
                return {
                    success: true,
                    message: "Event type not processed",
                };
            }

            // For sync_end events, connector_id is required
            if (!webhookData.connector_id) {
                console.error("connector_id is required for sync_end events");
                throw new Error("connector_id is required for sync_end events");
            }

            // Find the connection by Fivetran connector ID first
            const connection = await ctx.db.query.connections.findFirst({
                where: eq(connections.fivetranConnectionId, webhookData.connector_id),
            });

            if (!connection) {
                console.error(`Connection not found for connector ID: ${webhookData.connector_id}`);
                throw new Error(`Connection not found for connector ID: ${webhookData.connector_id}`);
            }

            // Create TRPC context for server-side call
            const webhookCtx = {
                db: ctx.db,
                session: {
                    user: {
                        id: connection.userId,
                        name: null,
                        email: "",
                        image: null
                    },
                    expires: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
                },
                headers: new Headers()
            };

            // Use server-side TRPC caller
            const caller = createCallerFactory(connectionsRouter)(webhookCtx);

            // Process in background to avoid webhook timeout
            // Don't await this to prevent timeouts
            void (async () => {
                try {
                    await caller.refreshStatus({ connectionId: connection.id });
                } catch (error) {
                    console.error("Failed to refresh connection status:", {
                        connectorId: webhookData.connector_id,
                        connectionId: connection.id,
                        error: error instanceof Error ? error.message : String(error),
                    });
                }
            })();

            console.log(`Accepted sync_end event for connector: ${webhookData.connector_id}, connection: ${connection.id}`);

            return {
                success: true,
                message: "Webhook received and processing in background",
                connector_id: webhookData.connector_id,
                connection_id: connection.id,
            };
        }),

    // Health check endpoint
    health: publicProcedure
        .query(() => {
            return {
                message: "Fivetran webhook endpoint is active",
                timestamp: new Date().toISOString(),
            };
        }),
});