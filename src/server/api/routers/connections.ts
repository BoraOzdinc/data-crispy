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

        // Fetch real-time status from Fivetran for each connection
        const apiKey = process.env.FIVETRAN_API_KEY!;
        const apiSecret = process.env.FIVETRAN_API_SECRET!;

        const connectionsWithStatus = await Promise.all(
            userConnections.map(async (connection) => {
                try {
                    const response = await fetch(
                        `https://api.fivetran.com/v1/connections/${connection.fivetranConnectionId}`,
                        {
                            headers: {
                                'Authorization': `Basic ${Buffer.from(`${apiKey}:${apiSecret}`).toString('base64')}`,
                            },
                        }
                    );

                    if (response.ok) {
                        const data = await response.json() as {
                            data: {
                                status: {
                                    setup_state: string;
                                    sync_state: string;
                                    update_state: string;
                                    schema_status?: string;
                                };
                            };
                        };
                        return {
                            ...connection,
                            setupState: data.data.status.setup_state,
                            syncState: data.data.status.sync_state,
                            updateState: data.data.status.update_state,
                            schemaStatus: data.data.status.schema_status,
                        };
                    }
                } catch (error) {
                    console.error(`Failed to fetch status for connection ${connection.id}:`, error);
                }

                // Return with stored status if API call fails
                return connection;
            })
        );

        return connectionsWithStatus;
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

            // Save to database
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
});