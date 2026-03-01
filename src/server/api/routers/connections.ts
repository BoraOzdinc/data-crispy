import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import {
    createTRPCRouter,
    protectedProcedure,
} from "~/server/api/trpc";
import { connections, connectorTypeIcons, connectorTypes, connectorTypeSupportedFeatures, users } from "~/server/db/schema";

export const connectionsRouter = createTRPCRouter({
    list: protectedProcedure.query(async ({ ctx }) => {
        const userConnections = await ctx.db.query.connections.findMany({
            where: eq(connections.userId, ctx.session.user.id),
        });

        // Auto-refresh status from Fivetran API for connections that need updating
        const syncingConnections = userConnections.filter(
            (c) => c.syncState === "syncing" ||
                   c.setupState === "incomplete" ||
                   c.updateState === "delayed_on_error"
        );

        if (syncingConnections.length > 0) {
            const apiKey = process.env.FIVETRAN_API_KEY;
            const apiSecret = process.env.FIVETRAN_API_SECRET;

            if (apiKey && apiSecret) {
                const authHeader = `Basic ${Buffer.from(`${apiKey}:${apiSecret}`).toString('base64')}`;

                await Promise.allSettled(
                    syncingConnections.map(async (connection) => {
                        try {
                            const res = await fetch(
                                `https://api.fivetran.com/v1/connections/${connection.fivetranConnectionId}`,
                                { headers: { Authorization: authHeader } }
                            );
                            if (!res.ok) return;

                            const data = await res.json() as {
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

                            // Update local DB with live status
                            connection.setupState = data.data.status.setup_state;
                            connection.syncState = data.data.status.sync_state;
                            connection.updateState = data.data.status.update_state;
                            connection.schemaStatus = data.data.status.schema_status ?? null;
                            connection.succeededAt = data.data.succeeded_at
                                ? new Date(data.data.succeeded_at)
                                : connection.succeededAt;

                            await ctx.db.update(connections)
                                .set({
                                    setupState: data.data.status.setup_state,
                                    syncState: data.data.status.sync_state,
                                    updateState: data.data.status.update_state,
                                    schemaStatus: data.data.status.schema_status,
                                    succeededAt: data.data.succeeded_at
                                        ? new Date(data.data.succeeded_at)
                                        : undefined,
                                })
                                .where(eq(connections.id, connection.id));
                        } catch (error) {
                            console.warn(`[Connections] Failed to refresh status for ${connection.id}:`, error);
                        }
                    })
                );
            }
        }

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

    syncConnections: protectedProcedure.mutation(async ({ ctx }) => {
        const apiKey = process.env.FIVETRAN_API_KEY!;
        const apiSecret = process.env.FIVETRAN_API_SECRET!;

        const connectorTypesResponse = await fetch(
            `https://api.fivetran.com/public/connector-types`,
            {
                headers: {
                    'Authorization': `Basic ${Buffer.from(`${apiKey}:${apiSecret}`).toString('base64')}`,
                },
            }
        );

        if (!connectorTypesResponse.ok) {
            const errorData = await connectorTypesResponse.json() as { message?: string };
            throw new Error(`Failed to fetch connector types: ${errorData.message ?? connectorTypesResponse.statusText}`);
        }

        const connectorTypesData = await connectorTypesResponse.json() as ConnectorTypes;

        // Clear existing data
        await ctx.db.delete(connectorTypeSupportedFeatures).where(sql`1=1`);
        await ctx.db.delete(connectorTypeIcons).where(sql`1=1`);
        await ctx.db.delete(connectorTypes).where(sql`1=1`);

        // Insert connector types
        for (const connector of connectorTypesData.data) {
            // Insert main connector type
            await ctx.db.insert(connectorTypes).values({
                id: connector.id,
                name: connector.name,
                type: connector.type,
                description: connector.description ?? null,
                iconUrl: connector.icon_url,
                linkToDocs: connector.link_to_docs,
                connectorClass: connector.connector_class,
                linkToErd: connector.link_to_erd ?? null,
                serviceStatus: connector.service_status,
                serviceStatusUpdatedAt: new Date(connector.service_status_updated_at),
            });

            // Insert icons
            for (let i = 0; i < connector.icons.length; i++) {
                const iconUrl = connector.icons[i];
                if (iconUrl) {
                    await ctx.db.insert(connectorTypeIcons).values({
                        connectorTypeId: connector.id,
                        iconUrl: iconUrl,
                        order: i,
                    });
                }
            }

            // Insert supported features
            for (const feature of connector.supported_features) {
                await ctx.db.insert(connectorTypeSupportedFeatures).values({
                    connectorTypeId: connector.id,
                    featureId: feature.id,
                    notes: feature.notes,
                });
            }
            console.log("Inserted connector type:", connector.name);

        }

        return {
            success: true,
            message: `Successfully synced ${connectorTypesData.data.length} connector types`
        };
    }),

    getConnectorTypes: protectedProcedure.query(async () => {
        const response = await fetch('https://api.fivetran.com/public/connector-types');

        if (!response.ok) {
            throw new Error(`Failed to fetch connector types: ${response.statusText}`);
        }

        const data = await response.json() as ConnectorTypes;

        // Filter to only include general_availability connectors, excluding Database and File types
        const filteredConnectors = data.data
            .filter(
                (connector) =>
                    connector.service_status === ServiceStatus.GeneralAvailability &&
                    connector.type !== Type.Database &&
                    connector.type !== Type.File
            )
            .map((connector) => ({
                id: connector.id,
                name: connector.name,
                type: connector.type,
                description: connector.description ?? null,
                iconUrl: connector.icon_url,
                icons: connector.icons,
                linkToDocs: connector.link_to_docs,
                connectorClass: connector.connector_class,
                linkToErd: connector.link_to_erd ?? null,
                serviceStatus: connector.service_status,
                supportedFeatures: connector.supported_features,
            }));

        return filteredConnectors;
    }),

    create: protectedProcedure
        .input(z.object({ serviceName: z.string() }))
        .mutation(async ({ ctx, input }) => {
            const userId = ctx.session.user.id;

            // Verify user exists in database
            const userRecord = await ctx.db.query.users.findFirst({
                where: eq(users.id, userId),
            });

            if (!userRecord) {
                throw new Error('User not found in database. Please log out and log back in.');
            }

            // Check if user is beta tier and enforce connection limits
            const userTier = ctx.session.user.tier;
            if (userTier === 'beta') {
                const userConnections = await ctx.db.query.connections.findMany({
                    where: eq(connections.userId, userId),
                });

                const connectionLimit = 1; // Beta users can have only 1 connection

                if (userConnections.length >= connectionLimit) {
                    throw new Error(`Connection limit reached. Beta users are limited to ${connectionLimit} connection.`);
                }
            }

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
                        redirect_uri: process.env.FIVETRAN_REDIRECT_URI ?? `${process.env.NEXTAUTH_URL ?? `https://${process.env.VERCEL_URL}`}/connections/callback/fivetran`,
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

            // Update sync state to syncing immediately without fetching from Fivetran
            await ctx.db.update(connections)
                .set({
                    syncState: "syncing",
                })
                .where(eq(connections.id, input.connectionId));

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
                            redirect_uri: process.env.FIVETRAN_REDIRECT_URI ?? `${process.env.NEXTAUTH_URL ?? `https://${process.env.VERCEL_URL}`}/connections/callback/fivetran`,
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

                // Fetch schema information to get updated table count and data count
                try {
                    const schemaResponse = await fetch(
                        `https://api.fivetran.com/v1/connectors/${connection.fivetranConnectionId}/schemas`,
                        {
                            headers: {
                                'Authorization': `Basic ${Buffer.from(`${apiKey}:${apiSecret}`).toString('base64')}`,
                            },
                        }
                    );

                    if (schemaResponse.ok) {
                        // Schema information fetched successfully, but we're not storing table/data counts
                        console.log('Schema information fetched successfully');
                    }
                } catch (error) {
                    console.warn('Failed to fetch schema information:', error);
                }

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
        })
});

export type ConnectorTypes = {
    code: string;
    data: Datum[];
}

export type Datum = {
    id: string;
    name: string;
    type: Type;
    description?: string;
    icon_url: string;
    icons: Array<null | string>;
    link_to_docs: string;
    connector_class: ConnectorClass;
    supported_features: SupportedFeature[];
    link_to_erd?: string;
    service_status: ServiceStatus;
    service_status_updated_at: Date;
}

export enum ConnectorClass {
    Lite = "lite",
    Standard = "standard",
}

export enum ServiceStatus {
    Beta = "beta",
    GeneralAvailability = "general_availability",
    PrivatePreview = "private_preview",
}

export type SupportedFeature = {
    id: ID;
    notes: string;
}

export enum ID {
    APIConfigurable = "API_CONFIGURABLE",
    AuthorizationViaAPI = "AUTHORIZATION_VIA_API",
    CaptureDeletes = "CAPTURE_DELETES",
    ColumnHashing = "COLUMN_HASHING",
    CustomData = "CUSTOM_DATA",
    DataBlocking = "DATA_BLOCKING",
    FivetranDataModels = "FIVETRAN_DATA_MODELS",
    HistoryMode = "HISTORY_MODE",
    PriorityFirstSync = "PRIORITY_FIRST_SYNC",
    PrivateNetworking = "PRIVATE_NETWORKING",
    ReSync = "RE_SYNC",
}

export enum Type {
    Database = "Database",
    Engineering = "Engineering",
    Events = "Events",
    File = "File",
    Finance = "Finance",
    Free = "Free",
    Function = "Function",
    HumanResources = "HumanResources",
    Hvr = "Hvr",
    Marketing = "Marketing",
    Productivity = "Productivity",
    Sales = "Sales",
    Security = "Security",
    Support = "Support",
}
