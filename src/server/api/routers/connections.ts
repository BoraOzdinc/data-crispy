import { eq } from "drizzle-orm";
import { z } from "zod";
import {
    createTRPCRouter,
    protectedProcedure,
} from "~/server/api/trpc";
import { connections } from "~/server/db/schema";

export const connectionsRouter = createTRPCRouter({
    list: protectedProcedure.query(async ({ ctx }) => {
        const userConnections = await ctx.db.query.connections.findMany({
            where: eq(connections.userId, ctx.session.user.id),
        });

        // Map connections to include status from stored data
        return userConnections.map((connection) => ({
            serviceName: connection.serviceName,
            id: connection.id,
            connectorId: connection.fivetranConnectionId,
            status: {
                setup_state: connection.setupState ?? 'unknown',
                sync_state: connection.syncState ?? 'unknown',
                update_state: connection.updateState ?? 'unknown',
                schema_status: connection.schemaStatus,
            },
            last_synced: connection.succeededAt?.toISOString(),
        }));
    }),

    create: protectedProcedure
        .input(z.object({ serviceName: z.string() }))
        .mutation(async ({ ctx, input }) => {
            const userId = ctx.session.user.id;
            const schemaName = `${input.serviceName}_${userId.replace(/-/g, '_')}_${Date.now()}`;

            const groupId = process.env.FIVETRAN_GROUP_ID!;
            const apiKey = process.env.FIVETRAN_API_KEY!;
            const apiSecret = process.env.FIVETRAN_API_SECRET!;

            const response = await fetch('https://api.fivetran.com/v1/connections', {
                method: 'POST',
                headers: {
                    'Authorization': `Basic ${Buffer.from(`${apiKey}:${apiSecret}`).toString('base64')}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    group_id: groupId,
                    service: input.serviceName,
                    run_setup_tests: false,
                    connect_card_config: {
                        redirect_uri: process.env.FIVETRAN_REDIRECT_URI ?? '/connections/callback',
                    },
                    config: { schema: schemaName },
                }),
            });

            if (!response.ok) {
                const errorData = await response.json() as { message?: string };
                throw new Error(`Failed to create Fivetran connection: ${errorData.message ?? response.statusText}`);
            }

            const data = await response.json() as {
                data: {
                    id: string;
                    schema: string;
                    status: {
                        setup_state: string;
                        sync_state: string;
                        update_state: string;
                        schema_status?: string;
                    };
                    connect_card: { uri: string };
                };
            };

            // Save to database with initial status
            await ctx.db.insert(connections).values({
                userId,
                fivetranConnectionId: data.data.id,
                serviceName: input.serviceName,
                schemaName: data.data.schema,
                setupState: data.data.status.setup_state,
                syncState: data.data.status.sync_state,
                updateState: data.data.status.update_state,
                schemaStatus: data.data.status.schema_status,
            });

            return { uri: data.data.connect_card.uri };
        }),

    sync: protectedProcedure
        .input(z.object({ connectionId: z.string() }))
        .mutation(async ({ ctx, input }) => {
            // Find the connection
            const connection = await ctx.db.query.connections.findFirst({
                where: eq(connections.id, input.connectionId),
            });

            if (!connection) {
                throw new Error('Connection not found');
            }

            // Verify the connection belongs to the user
            if (connection.userId !== ctx.session.user.id) {
                throw new Error('Unauthorized');
            }

            const apiKey = process.env.FIVETRAN_API_KEY!;
            const apiSecret = process.env.FIVETRAN_API_SECRET!;

            // Trigger a sync via Fivetran API
            const response = await fetch(
                `https://api.fivetran.com/v1/connectors/${connection.fivetranConnectionId}/force`,
                {
                    method: 'POST',
                    headers: {
                        'Authorization': `Basic ${Buffer.from(`${apiKey}:${apiSecret}`).toString('base64')}`,
                        'Content-Type': 'application/json',
                    },
                }
            );

            if (!response.ok) {
                const errorData = await response.json() as { message?: string };
                throw new Error(`Failed to trigger sync: ${errorData.message ?? response.statusText}`);
            }

            // Fetch updated status after triggering sync
            const statusResponse = await fetch(
                `https://api.fivetran.com/v1/connections/${connection.fivetranConnectionId}`,
                {
                    headers: {
                        'Authorization': `Basic ${Buffer.from(`${apiKey}:${apiSecret}`).toString('base64')}`,
                    },
                }
            );

            if (statusResponse.ok) {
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

                // Update status in database
                await ctx.db.update(connections)
                    .set({
                        setupState: statusData.data.status.setup_state,
                        syncState: statusData.data.status.sync_state,
                        updateState: statusData.data.status.update_state,
                        schemaStatus: statusData.data.status.schema_status,
                        succeededAt: new Date(statusData.data.succeeded_at),
                    })
                    .where(eq(connections.id, input.connectionId));
            }

            return { success: true, message: 'Sync triggered successfully' };
        }),

    getConnectCard: protectedProcedure
        .input(z.object({ connectionId: z.string() }))
        .mutation(async ({ ctx, input }) => {
            // Find the connection
            const connection = await ctx.db.query.connections.findFirst({
                where: eq(connections.id, input.connectionId),
            });

            if (!connection) {
                throw new Error('Connection not found');
            }

            // Verify the connection belongs to the user
            if (connection.userId !== ctx.session.user.id) {
                throw new Error('Unauthorized');
            }

            const apiKey = process.env.FIVETRAN_API_KEY!;
            const apiSecret = process.env.FIVETRAN_API_SECRET!;

            // Get connect card from Fivetran API
            const response = await fetch(
                `https://api.fivetran.com/v1/connections/${connection.fivetranConnectionId}/connect-card`,
                {
                    method: 'POST',
                    headers: {
                        'Authorization': `Basic ${Buffer.from(`${apiKey}:${apiSecret}`).toString('base64')}`,
                        'Content-Type': 'application/json',
                    },
                    body: JSON.stringify({
                        connect_card_config: {
                            redirect_uri: process.env.FIVETRAN_REDIRECT_URI ?? '/connections/callback',
                        },
                    }),
                }
            );

            if (!response.ok) {
                const errorData = await response.json() as { message?: string };
                throw new Error(`Failed to get connect card: ${errorData.message ?? response.statusText}`);
            }

            const data = await response.json() as {
                data: {
                    connector_id: string;
                    connect_card: {
                        token: string;
                        uri: string;
                    };
                    connect_card_config: {
                        redirect_uri: string;
                        hide_setup_guide: boolean;
                    };
                };
            };

            // Fetch updated status after getting connect card
            const statusResponse = await fetch(
                `https://api.fivetran.com/v1/connections/${connection.fivetranConnectionId}`,
                {
                    headers: {
                        'Authorization': `Basic ${Buffer.from(`${apiKey}:${apiSecret}`).toString('base64')}`,
                    },
                }
            );

            if (statusResponse.ok) {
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

                // Update status in database
                await ctx.db.update(connections)
                    .set({
                        setupState: statusData.data.status.setup_state,
                        syncState: statusData.data.status.sync_state,
                        updateState: statusData.data.status.update_state,
                        schemaStatus: statusData.data.status.schema_status,
                        succeededAt: statusData.data.succeeded_at ? new Date(statusData.data.succeeded_at) : null,
                    })
                    .where(eq(connections.id, input.connectionId));
            }

            return { uri: data.data.connect_card.uri };
        }),

    delete: protectedProcedure
        .input(z.object({ connectionId: z.string() }))
        .mutation(async ({ ctx, input }) => {
            // Find the connection
            const connection = await ctx.db.query.connections.findFirst({
                where: eq(connections.id, input.connectionId),
            });

            if (!connection) {
                throw new Error('Connection not found');
            }

            // Verify the connection belongs to the user
            if (connection.userId !== ctx.session.user.id) {
                throw new Error('Unauthorized');
            }

            const apiKey = process.env.FIVETRAN_API_KEY!;
            const apiSecret = process.env.FIVETRAN_API_SECRET!;

            // Delete connection from Fivetran (this will also handle BigQuery cleanup)
            const response = await fetch(
                `https://api.fivetran.com/v1/connectors/${connection.fivetranConnectionId}`,
                {
                    method: 'DELETE',
                    headers: {
                        'Authorization': `Basic ${Buffer.from(`${apiKey}:${apiSecret}`).toString('base64')}`,
                    },
                }
            );

            if (!response.ok) {
                const errorData = await response.json() as { message?: string };
                throw new Error(`Failed to delete connection from Fivetran: ${errorData.message ?? response.statusText}`);
            }

            // Delete connection from PostgreSQL database
            await ctx.db.delete(connections).where(eq(connections.id, input.connectionId));

            return { success: true, message: 'Connection deleted successfully' };
        }),

    refreshStatus: protectedProcedure
        .input(z.object({ connectionId: z.string() }))
        .mutation(async ({ ctx, input }) => {
            // Find the connection
            const connection = await ctx.db.query.connections.findFirst({
                where: eq(connections.id, input.connectionId),
            });

            if (!connection) {
                throw new Error('Connection not found');
            }

            // Verify the connection belongs to the user
            if (connection.userId !== ctx.session.user.id) {
                throw new Error('Unauthorized');
            }

            const apiKey = process.env.FIVETRAN_API_KEY!;
            const apiSecret = process.env.FIVETRAN_API_SECRET!;

            // Fetch current status from Fivetran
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

            // Update status in database
            await ctx.db.update(connections)
                .set({
                    setupState: statusData.data.status.setup_state,
                    syncState: statusData.data.status.sync_state,
                    updateState: statusData.data.status.update_state,
                    schemaStatus: statusData.data.status.schema_status,
                    succeededAt: statusData.data.succeeded_at ? new Date(statusData.data.succeeded_at) : null,
                })
                .where(eq(connections.id, input.connectionId));

            return { success: true, message: 'Status refreshed successfully' };
        }),
});