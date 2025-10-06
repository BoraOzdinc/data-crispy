import { and, eq, ne, sql } from "drizzle-orm";
import { z } from "zod";
import {
    createTRPCRouter,
    protectedProcedure,
} from "~/server/api/trpc";
import { connections, connectorTypeIcons, connectorTypes, connectorTypeSupportedFeatures } from "~/server/db/schema";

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
            totalTables: connection.totalTables ?? 0,
            totalDataCount: connection.totalDataCount ?? 0,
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

    getConnectorTypes: protectedProcedure.query(async ({ ctx }) => {
        const connectorTypesWithRelations = await ctx.db.query.connectorTypes.findMany({
            where: and(
                eq(connectorTypes.serviceStatus, 'general_availability'),
                ne(connectorTypes.type, 'Database'),
                ne(connectorTypes.type, 'File')
            ),
            with: {
                icons: true,
                supportedFeatures: true,
            },
        });

        return connectorTypesWithRelations;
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

                // Fetch schema information to get updated table count and data count
                let totalTables = 0;
                let totalDataCount = 0;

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
                        const schemaData = await schemaResponse.json() as {
                            code: string;
                            data: {
                                enable_new_by_default: boolean;
                                schemas: Record<string, {
                                    name_in_destination: string;
                                    enabled: boolean;
                                    tables: Record<string, {
                                        name_in_destination: string;
                                        enabled: boolean;
                                        enabled_patch_settings: {
                                            allowed: boolean;
                                        };
                                        supports_columns_config: boolean;
                                    }>;
                                }>;
                                schema_change_handling: string;
                            };
                        };

                        // Count enabled tables
                        const schemas = schemaData.data.schemas;
                        for (const schemaName in schemas) {
                            const schema = schemas[schemaName];
                            if (schema?.enabled) {
                                const tables = schema.tables;
                                for (const tableName in tables) {
                                    const table = tables[tableName];
                                    if (table?.enabled) {
                                        totalTables++;
                                    }
                                }
                            }
                        }

                        // Get data count from BigQuery
                        try {
                            const { BigQuery } = await import('@google-cloud/bigquery');
                            const credentials = process.env.GOOGLE_CREDENTIALS ? JSON.parse(Buffer.from(process.env.GOOGLE_CREDENTIALS, 'base64').toString()) as object : undefined;
                            const bigquery = new BigQuery({ projectId: process.env.GOOGLE_CLOUD_PROJECT_ID, credentials });

                            // Get all enabled tables and count their rows
                            for (const schemaName in schemas) {
                                const schema = schemas[schemaName];
                                if (schema?.enabled) {
                                    const tables = schema.tables;
                                    for (const tableName in tables) {
                                        const table = tables[tableName];
                                        if (table?.enabled) {
                                            try {
                                                const query = `SELECT COUNT(*) as row_count FROM \`${process.env.GOOGLE_CLOUD_PROJECT_ID}.${schema.name_in_destination}.${table.name_in_destination}\``;
                                                const [rows] = await bigquery.query({ query });
                                                const rowCount = (rows[0] as { row_count: string | number })?.row_count ?? 0;
                                                totalDataCount += Number(rowCount);
                                            } catch (tableError) {
                                                console.warn(`Failed to count rows for table ${table.name_in_destination}:`, tableError);
                                                // Continue with other tables
                                            }
                                        }
                                    }
                                }
                            }
                        } catch (error) {
                            console.warn('Failed to fetch data count from BigQuery:', error);
                            // Continue without data count if BigQuery is not available
                        }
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
                        totalTables: totalTables,
                        totalDataCount: totalDataCount,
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

            /* // Fetch schema information to get table count and data count
            let totalTables = 0;
            let totalDataCount = 0;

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
                    const schemaData = await schemaResponse.json() as {
                        code: string;
                        data: {
                            enable_new_by_default: boolean;
                            schemas: Record<string, {
                                name_in_destination: string;
                                enabled: boolean;
                                tables: Record<string, {
                                    name_in_destination: string;
                                    enabled: boolean;
                                    enabled_patch_settings: {
                                        allowed: boolean;
                                    };
                                    supports_columns_config: boolean;
                                }>;
                            }>;
                            schema_change_handling: string;
                        };
                    };

                    // Count enabled tables
                    const schemas = schemaData.data.schemas;
                    for (const schemaName in schemas) {
                        const schema = schemas[schemaName];
                        if (schema?.enabled) {
                            const tables = schema.tables;
                            for (const tableName in tables) {
                                const table = tables[tableName];
                                if (table?.enabled) {
                                    totalTables++;
                                }
                            }
                        }
                    }

                    // Get data count from BigQuery
                    try {
                        const { BigQuery } = await import('@google-cloud/bigquery');
                        const credentials = process.env.GOOGLE_CREDENTIALS ? JSON.parse(Buffer.from(process.env.GOOGLE_CREDENTIALS, 'base64').toString()) as object : undefined;
                        const bigquery = new BigQuery({ projectId: process.env.GOOGLE_CLOUD_PROJECT_ID, credentials });

                        // Get all enabled tables and count their rows
                        const schemas = schemaData.data.schemas;
                        for (const schemaName in schemas) {
                            const schema = schemas[schemaName];
                            if (schema?.enabled) {
                                const tables = schema.tables;
                                for (const tableName in tables) {
                                    const table = tables[tableName];
                                    if (table?.enabled) {
                                        try {
                                            const query = `SELECT COUNT(*) as row_count FROM \`${process.env.GOOGLE_CLOUD_PROJECT_ID}.${schema.name_in_destination}.${table.name_in_destination}\``;
                                            const [rows] = await bigquery.query({ query });
                                            const rowCount = (rows[0] as { row_count: string | number })?.row_count ?? 0;
                                            totalDataCount += Number(rowCount);
                                        } catch (tableError) {
                                            console.warn(`Failed to count rows for table ${table.name_in_destination}:`, tableError);
                                            // Continue with other tables
                                        }
                                    }
                                }
                            }
                        }
                    } catch (error) {
                        console.warn('Failed to fetch data count from BigQuery:', error);
                        // Continue without data count if BigQuery is not available
                    }
                }
            } catch (error) {
                console.warn('Failed to fetch schema information:', error);
                // Continue without schema info if not available
            }

            // Update status and metrics in database
            await ctx.db.update(connections)
                .set({
                    setupState: statusData.data.status.setup_state,
                    syncState: statusData.data.status.sync_state,
                    updateState: statusData.data.status.update_state,
                    schemaStatus: statusData.data.status.schema_status,
                    succeededAt: statusData.data.succeeded_at ? new Date(statusData.data.succeeded_at) : null,
                    totalTables: totalTables,
                    totalDataCount: totalDataCount,
                })
                .where(eq(connections.id, input.connectionId)); */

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
