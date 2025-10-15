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
  (t) => [index("chat_user_id_idx").on(t.userId)],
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
    // New fields for complete chat response structure
    msgText: d.text(), // The conversational AI response text (for assistant messages)
    generatedInsights: d.text(), // The insights and analysis generated by the AI (for assistant messages)
    responseData: d.jsonb(), // The structured data response from AI (for assistant messages)
    // Legacy fields (keeping for backward compatibility)
    createdAt: d
      .timestamp({ mode: "date", withTimezone: true })
      .default(sql`CURRENT_TIMESTAMP`)
      .notNull(),
  }),
  (t) => [index("message_chat_id_idx").on(t.chatId)],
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

export const userUsage = createTable("user_usage", (d) => ({
  id: d
    .varchar({ length: 255 })
    .notNull()
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  userId: d
    .varchar({ length: 255 })
    .notNull()
    .references(() => users.id),
  date: d
    .date()
    .notNull(),
  chatMessages: d
    .integer()
    .notNull()
    .default(0),
  createdAt: d
    .timestamp({ mode: "date", withTimezone: true })
    .default(sql`CURRENT_TIMESTAMP`)
    .notNull(),
  updatedAt: d
    .timestamp({ mode: "date", withTimezone: true })
    .default(sql`CURRENT_TIMESTAMP`)
    .notNull(),
}));

export type UserUsage = InferSelectModel<typeof userUsage>;

export const userUsageRelations = relations(userUsage, ({ one }) => ({
  user: one(users, { fields: [userUsage.userId], references: [users.id] }),
}));
