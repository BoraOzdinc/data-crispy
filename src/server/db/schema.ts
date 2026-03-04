import { relations, sql, type InferSelectModel } from "drizzle-orm";
import { index, pgTableCreator, primaryKey } from "drizzle-orm/pg-core";
import { type AdapterAccount } from "next-auth/adapters";

/**
 * This is an example of how to use the multi-project schema feature of Drizzle ORM. Use the same
 * database instance for multiple projects.
 *
 * @see https://orm.drizzle.team/docs/goodies#multi-project-schema
 */
export const createTable = pgTableCreator((name) => `data-crispy_${name}`);


export const users = createTable("user", (d) => ({
  id: d
    .varchar({ length: 255 })
    .notNull()
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  name: d.varchar({ length: 255 }),
  email: d.varchar({ length: 255 }).notNull(),
  emailVerified: d
    .timestamp({
      mode: "date",
      withTimezone: true,
    })
    .default(sql`CURRENT_TIMESTAMP`),
  image: d.varchar({ length: 255 }),
  password: d.varchar({ length: 255 }), // For credentials authentication
  tier: d.varchar({ length: 50 }), // free, pro, enterprise, null
  polarCustomerId: d.varchar({ length: 255 }), // Polar Customer ID
}));

export const usersRelations = relations(users, ({ many }) => ({
  accounts: many(accounts),
  usage: many(userUsage),
  subscriptions: many(subscriptions),
  orders: many(orders),
}));

export const accounts = createTable(
  "account",
  (d) => ({
    userId: d
      .varchar({ length: 255 })
      .notNull()
      .references(() => users.id),
    type: d.varchar({ length: 255 }).$type<AdapterAccount["type"]>().notNull(),
    provider: d.varchar({ length: 255 }).notNull(),
    providerAccountId: d.varchar({ length: 255 }).notNull(),
    refresh_token: d.text(),
    access_token: d.text(),
    expires_at: d.integer(),
    token_type: d.varchar({ length: 255 }),
    scope: d.varchar({ length: 255 }),
    id_token: d.text(),
    session_state: d.varchar({ length: 255 }),
  }),
  (t) => [
    primaryKey({ columns: [t.provider, t.providerAccountId] }),
    index("account_user_id_idx").on(t.userId),
  ],
);

export const accountsRelations = relations(accounts, ({ one }) => ({
  user: one(users, { fields: [accounts.userId], references: [users.id] }),
}));

export const sessions = createTable(
  "session",
  (d) => ({
    sessionToken: d.varchar({ length: 255 }).notNull().primaryKey(),
    userId: d
      .varchar({ length: 255 })
      .notNull()
      .references(() => users.id),
    expires: d.timestamp({ mode: "date", withTimezone: true }).notNull(),
  }),
  (t) => [index("t_user_id_idx").on(t.userId)],
);

export const sessionsRelations = relations(sessions, ({ one }) => ({
  user: one(users, { fields: [sessions.userId], references: [users.id] }),
}));

export const verificationTokens = createTable(
  "verification_token",
  (d) => ({
    identifier: d.varchar({ length: 255 }).notNull(),
    token: d.varchar({ length: 255 }).notNull(),
    expires: d.timestamp({ mode: "date", withTimezone: true }).notNull(),
  }),
  (t) => [primaryKey({ columns: [t.identifier, t.token] })],
);

export const connections = createTable("connection", (d) => ({
  id: d
    .varchar({ length: 255 })
    .notNull()
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  userId: d
    .varchar({ length: 255 })
    .notNull()
    .references(() => users.id),
  fivetranConnectionId: d.varchar({ length: 255 }).notNull(),
  serviceName: d.varchar({ length: 255 }).notNull(),
  schemaName: d.varchar({ length: 255 }).notNull(),
  setupState: d.varchar({ length: 50 }),
  syncState: d.varchar({ length: 50 }),
  updateState: d.varchar({ length: 50 }),
  schemaStatus: d.varchar({ length: 50 }),
  succeededAt: d.timestamp({ mode: "date", withTimezone: true }),
  // Embedding processing fields
  needsEmbedding: d.boolean().default(false).notNull(),
  lastEmbeddingAt: d.timestamp({ mode: "date", withTimezone: true }),
  embeddingStatus: d.varchar({ length: 50 }), // pending | processing | completed | failed
  embeddingError: d.text(),
  embeddingRetryCount: d.integer().default(0).notNull(),
}));

export type Connection = InferSelectModel<typeof connections>;

export const connectionsRelations = relations(connections, ({ one }) => ({
  user: one(users, { fields: [connections.userId], references: [users.id] }),
}));

export const chats = createTable(
  "chat",
  (d) => ({
    id: d
      .varchar({ length: 255 })
      .notNull()
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: d
      .varchar({ length: 255 })
      .notNull()
      .references(() => users.id),
    title: d.varchar({ length: 500 }),
    createdAt: d
      .timestamp({ mode: "date", withTimezone: true })
      .default(sql`CURRENT_TIMESTAMP`)
      .notNull(),
    updatedAt: d
      .timestamp({ mode: "date", withTimezone: true })
      .default(sql`CURRENT_TIMESTAMP`)
      .notNull(),
  }),
  (t) => [
    index("chat_user_id_idx").on(t.userId),
    index("chat_user_id_updated_at_idx").on(t.userId, t.updatedAt),
  ],
);

export type Chat = InferSelectModel<typeof chats>;

export const chatsRelations = relations(chats, ({ one, many }) => ({
  user: one(users, { fields: [chats.userId], references: [users.id] }),
  messages: many(messages),
}));

export const messages = createTable(
  "message",
  (d) => ({
    id: d
      .varchar({ length: 255 })
      .notNull()
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    chatId: d
      .varchar({ length: 255 })
      .notNull()
      .references(() => chats.id, { onDelete: "cascade" }),
    role: d.varchar({ length: 50 }).notNull(), // 'user' | 'assistant' | 'system'
    msgText: d.text(),
    generatedInsights: d.text(),
    responseData: d.jsonb(),
    // Token usage tracking
    inputTokens: d.integer(),
    outputTokens: d.integer(),
    totalTokens: d.integer(),
    createdAt: d
      .timestamp({ mode: "date", withTimezone: true })
      .default(sql`CURRENT_TIMESTAMP`)
      .notNull(),
  }),
  (t) => [
    index("message_chat_id_idx").on(t.chatId),
    index("message_chat_id_created_at_idx").on(t.chatId, t.createdAt),
  ],
);

export type Message = InferSelectModel<typeof messages>;

export const messagesRelations = relations(messages, ({ one }) => ({
  chat: one(chats, { fields: [messages.chatId], references: [chats.id] }),
}));

// Connector Types Schema
export const connectorTypes = createTable("connector_type", (d) => ({
  id: d.varchar({ length: 255 }).notNull().primaryKey(),
  name: d.varchar({ length: 255 }).notNull(),
  type: d.varchar({ length: 100 }).notNull(), // Database, Engineering, Events, etc.
  description: d.text(),
  iconUrl: d.varchar({ length: 500 }).notNull(),
  linkToDocs: d.varchar({ length: 500 }).notNull(),
  connectorClass: d.varchar({ length: 50 }).notNull(), // lite or standard
  linkToErd: d.varchar({ length: 500 }),
  serviceStatus: d.varchar({ length: 50 }).notNull(), // beta, general_availability, private_preview
  serviceStatusUpdatedAt: d.timestamp({ mode: "date", withTimezone: true }).notNull(),
  createdAt: d
    .timestamp({ mode: "date", withTimezone: true })
    .default(sql`CURRENT_TIMESTAMP`)
    .notNull(),
  updatedAt: d
    .timestamp({ mode: "date", withTimezone: true })
    .default(sql`CURRENT_TIMESTAMP`)
    .notNull(),
}));

export type ConnectorType = InferSelectModel<typeof connectorTypes>;

export const connectorTypeIcons = createTable("connector_type_icon", (d) => ({
  id: d
    .varchar({ length: 255 })
    .notNull()
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  connectorTypeId: d
    .varchar({ length: 255 })
    .notNull()
    .references(() => connectorTypes.id, { onDelete: "cascade" }),
  iconUrl: d.varchar({ length: 500 }),
  order: d.integer().notNull(),
}));

export type ConnectorTypeIcon = InferSelectModel<typeof connectorTypeIcons>;

export const connectorTypeSupportedFeatures = createTable("connector_type_supported_feature", (d) => ({
  id: d
    .varchar({ length: 255 })
    .notNull()
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  connectorTypeId: d
    .varchar({ length: 255 })
    .notNull()
    .references(() => connectorTypes.id, { onDelete: "cascade" }),
  featureId: d.varchar({ length: 100 }).notNull(), // API_CONFIGURABLE, AUTHORIZATION_VIA_API, etc.
  notes: d.text().notNull(),
}));

export type ConnectorTypeSupportedFeature = InferSelectModel<typeof connectorTypeSupportedFeatures>;

// Relations
export const connectorTypesRelations = relations(connectorTypes, ({ many }) => ({
  icons: many(connectorTypeIcons),
  supportedFeatures: many(connectorTypeSupportedFeatures),
}));

export const connectorTypeIconsRelations = relations(connectorTypeIcons, ({ one }) => ({
  connectorType: one(connectorTypes, {
    fields: [connectorTypeIcons.connectorTypeId],
    references: [connectorTypes.id]
  }),
}));

export const connectorTypeSupportedFeaturesRelations = relations(connectorTypeSupportedFeatures, ({ one }) => ({
  connectorType: one(connectorTypes, {
    fields: [connectorTypeSupportedFeatures.connectorTypeId],
    references: [connectorTypes.id]
  }),
}));

export const userUsage = createTable(
  "user_usage",
  (d) => ({
    id: d
      .varchar({ length: 255 })
      .notNull()
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: d
      .varchar({ length: 255 })
      .notNull()
      .references(() => users.id),
    date: d.date().notNull(),
    chatMessages: d.integer().notNull().default(0),
    totalInputTokens: d.integer().notNull().default(0),
    totalOutputTokens: d.integer().notNull().default(0),
    createdAt: d
      .timestamp({ mode: "date", withTimezone: true })
      .default(sql`CURRENT_TIMESTAMP`)
      .notNull(),
    updatedAt: d
      .timestamp({ mode: "date", withTimezone: true })
      .default(sql`CURRENT_TIMESTAMP`)
      .notNull(),
  }),
  (t) => [index("user_usage_user_date_idx").on(t.userId, t.date)],
);

export type UserUsage = InferSelectModel<typeof userUsage>;

export const userUsageRelations = relations(userUsage, ({ one }) => ({
  user: one(users, { fields: [userUsage.userId], references: [users.id] }),
}));

// Table to store each source connected via Fivetran
export const sources = createTable("source", (d) => ({
  id: d.varchar({ length: 255 }).notNull().primaryKey().$defaultFn(() => crypto.randomUUID()),
  fivetranServiceName: d.varchar({ length: 255 }).notNull(),
  lastSyncedAt: d.timestamp({ mode: "date", withTimezone: true }),
  lastSummarizedAt: d.timestamp({ mode: "date", withTimezone: true }),
  createdAt: d.timestamp({ mode: "date", withTimezone: true }).default(sql`CURRENT_TIMESTAMP`).notNull(),
  updatedAt: d.timestamp({ mode: "date", withTimezone: true }).default(sql`CURRENT_TIMESTAMP`).notNull(),
}));

// Table to store each table from a source schema, along with AI-generated summary and embedding
export const sourceTables = createTable("source_table", (d) => ({
  id: d.varchar({ length: 255 }).notNull().primaryKey().$defaultFn(() => crypto.randomUUID()),
  sourceId: d.varchar({ length: 255 }).notNull().references(() => sources.id),
  tableName: d.varchar({ length: 255 }).notNull(),
  rawSchema: d.jsonb(), // raw column data from BigQuery
  summary: d.text(), // AI-generated description
  embedding: d.vector({ dimensions: 768 }), // Google text-embedding-004 produces 768 dimensions
  tokenCount: d.integer(), // optional: track GPT token usage
  updatedAt: d.timestamp({ mode: "date", withTimezone: true }).default(sql`CURRENT_TIMESTAMP`).notNull(),
}));

export const sourceTablesRelations = relations(sourceTables, ({ one }) => ({
  source: one(sources, { fields: [sourceTables.sourceId], references: [sources.id] }),
}));


// Optional: track schema summarization jobs for monitoring
export const schemaSummaryJobs = createTable("schema_summary_job", (d) => ({
  id: d.varchar({ length: 255 }).notNull().primaryKey().$defaultFn(() => crypto.randomUUID()),
  sourceId: d.varchar({ length: 255 }).notNull().references(() => sources.id),
  startedAt: d.timestamp({ mode: "date", withTimezone: true }).default(sql`CURRENT_TIMESTAMP`).notNull(),
  finishedAt: d.timestamp({ mode: "date", withTimezone: true }),
  status: d.varchar({ length: 50 }).notNull().default("pending"), // pending | running | success | failed
  message: d.text(),
}));

export const schemaSummaryJobsRelations = relations(schemaSummaryJobs, ({ one }) => ({
  source: one(sources, { fields: [schemaSummaryJobs.sourceId], references: [sources.id] }),
}));

// Subscription management (synced from Polar via webhooks)
export const subscriptions = createTable(
  "subscription",
  (d) => ({
    id: d
      .varchar({ length: 255 })
      .notNull()
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: d
      .varchar({ length: 255 })
      .notNull()
      .references(() => users.id),
    polarSubscriptionId: d.varchar({ length: 255 }).notNull().unique(),
    polarProductId: d.varchar({ length: 255 }).notNull(),
    status: d.varchar({ length: 50 }).notNull(), // active, canceled, revoked, past_due
    currentPeriodStart: d.timestamp({ mode: "date", withTimezone: true }),
    currentPeriodEnd: d.timestamp({ mode: "date", withTimezone: true }),
    cancelAtPeriodEnd: d.boolean().default(false).notNull(),
    canceledAt: d.timestamp({ mode: "date", withTimezone: true }),
    productName: d.varchar({ length: 255 }),
    priceAmount: d.integer(), // in cents
    priceInterval: d.varchar({ length: 50 }), // month, year
    tier: d.varchar({ length: 50 }),
    createdAt: d
      .timestamp({ mode: "date", withTimezone: true })
      .default(sql`CURRENT_TIMESTAMP`)
      .notNull(),
    updatedAt: d
      .timestamp({ mode: "date", withTimezone: true })
      .default(sql`CURRENT_TIMESTAMP`)
      .notNull(),
  }),
  (t) => [
    index("subscription_user_id_idx").on(t.userId),
    index("subscription_polar_id_idx").on(t.polarSubscriptionId),
  ],
);

export type Subscription = InferSelectModel<typeof subscriptions>;

export const subscriptionsRelations = relations(subscriptions, ({ one, many }) => ({
  user: one(users, { fields: [subscriptions.userId], references: [users.id] }),
  orders: many(orders),
}));

// Order / billing history (synced from Polar via webhooks)
export const orders = createTable(
  "order",
  (d) => ({
    id: d
      .varchar({ length: 255 })
      .notNull()
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: d
      .varchar({ length: 255 })
      .notNull()
      .references(() => users.id),
    polarOrderId: d.varchar({ length: 255 }).notNull().unique(),
    subscriptionId: d.varchar({ length: 255 }).references(() => subscriptions.id),
    amount: d.integer().notNull(), // in cents
    currency: d.varchar({ length: 10 }).notNull().default("usd"),
    status: d.varchar({ length: 50 }).notNull(), // paid, refunded, pending
    productName: d.varchar({ length: 255 }),
    billingReason: d.varchar({ length: 100 }),
    invoiceUrl: d.varchar({ length: 500 }),
    createdAt: d
      .timestamp({ mode: "date", withTimezone: true })
      .default(sql`CURRENT_TIMESTAMP`)
      .notNull(),
  }),
  (t) => [index("order_user_id_idx").on(t.userId)],
);

export type Order = InferSelectModel<typeof orders>;

export const ordersRelations = relations(orders, ({ one }) => ({
  user: one(users, { fields: [orders.userId], references: [users.id] }),
  subscription: one(subscriptions, { fields: [orders.subscriptionId], references: [subscriptions.id] }),
}));