import { pgTable, index, foreignKey, varchar, timestamp, text, jsonb, boolean, integer, primaryKey } from "drizzle-orm/pg-core"
import { sql } from "drizzle-orm"



export const dataCrispyChat = pgTable("data-crispy_chat", {
	id: varchar({ length: 255 }).primaryKey().notNull(),
	userId: varchar({ length: 255 }).notNull(),
	title: varchar({ length: 500 }),
	createdAt: timestamp({ withTimezone: true, mode: 'string' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
	updatedAt: timestamp({ withTimezone: true, mode: 'string' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
}, (table) => [
	index("chat_user_id_idx").using("btree", table.userId.asc().nullsLast().op("text_ops")),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [dataCrispyUser.id],
			name: "data-crispy_chat_userId_data-crispy_user_id_fk"
		}),
]);

export const dataCrispyMessage = pgTable("data-crispy_message", {
	id: varchar({ length: 255 }).primaryKey().notNull(),
	chatId: varchar({ length: 255 }).notNull(),
	role: varchar({ length: 50 }).notNull(),
	content: text().notNull(),
	streamdown: text(),
	data: jsonb(),
	query: text(),
	sourceResults: jsonb(),
	createdAt: timestamp({ withTimezone: true, mode: 'string' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
	contextUsed: jsonb(),
	isContextual: boolean().default(false),
	msgText: text(),
	generatedInsights: text(),
	responseData: jsonb(),
}, (table) => [
	index("message_chat_id_idx").using("btree", table.chatId.asc().nullsLast().op("text_ops")),
	foreignKey({
			columns: [table.chatId],
			foreignColumns: [dataCrispyChat.id],
			name: "data-crispy_message_chatId_data-crispy_chat_id_fk"
		}).onDelete("cascade"),
]);

export const dataCrispyConnectorTypeSupportedFeature = pgTable("data-crispy_connector_type_supported_feature", {
	id: varchar({ length: 255 }).primaryKey().notNull(),
	connectorTypeId: varchar({ length: 255 }).notNull(),
	featureId: varchar({ length: 100 }).notNull(),
	notes: text().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.connectorTypeId],
			foreignColumns: [dataCrispyConnectorType.id],
			name: "data-crispy_connector_type_supported_feature_connectorTypeId_da"
		}).onDelete("cascade"),
]);

export const dataCrispyConnectorType = pgTable("data-crispy_connector_type", {
	id: varchar({ length: 255 }).primaryKey().notNull(),
	name: varchar({ length: 255 }).notNull(),
	type: varchar({ length: 100 }).notNull(),
	description: text(),
	iconUrl: varchar({ length: 500 }).notNull(),
	linkToDocs: varchar({ length: 500 }).notNull(),
	connectorClass: varchar({ length: 50 }).notNull(),
	linkToErd: varchar({ length: 500 }),
	serviceStatus: varchar({ length: 50 }).notNull(),
	serviceStatusUpdatedAt: timestamp({ withTimezone: true, mode: 'string' }).notNull(),
	createdAt: timestamp({ withTimezone: true, mode: 'string' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
	updatedAt: timestamp({ withTimezone: true, mode: 'string' }).default(sql`CURRENT_TIMESTAMP`).notNull(),
});

export const dataCrispyConnectorTypeIcon = pgTable("data-crispy_connector_type_icon", {
	id: varchar({ length: 255 }).primaryKey().notNull(),
	connectorTypeId: varchar({ length: 255 }).notNull(),
	iconUrl: varchar({ length: 500 }),
	order: integer().notNull(),
}, (table) => [
	foreignKey({
			columns: [table.connectorTypeId],
			foreignColumns: [dataCrispyConnectorType.id],
			name: "data-crispy_connector_type_icon_connectorTypeId_data-crispy_con"
		}).onDelete("cascade"),
]);

export const dataCrispySession = pgTable("data-crispy_session", {
	sessionToken: varchar({ length: 255 }).primaryKey().notNull(),
	userId: varchar({ length: 255 }).notNull(),
	expires: timestamp({ withTimezone: true, mode: 'string' }).notNull(),
}, (table) => [
	index("t_user_id_idx").using("btree", table.userId.asc().nullsLast().op("text_ops")),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [dataCrispyUser.id],
			name: "data-crispy_session_userId_data-crispy_user_id_fk"
		}),
]);

export const dataCrispyConnection = pgTable("data-crispy_connection", {
	id: varchar({ length: 255 }).primaryKey().notNull(),
	userId: varchar({ length: 255 }).notNull(),
	fivetranConnectionId: varchar({ length: 255 }).notNull(),
	serviceName: varchar({ length: 255 }).notNull(),
	schemaName: varchar({ length: 255 }).notNull(),
	setupState: varchar({ length: 50 }),
	syncState: varchar({ length: 50 }),
	updateState: varchar({ length: 50 }),
	schemaStatus: varchar({ length: 50 }),
	succeededAt: timestamp({ withTimezone: true, mode: 'string' }),
}, (table) => [
	foreignKey({
			columns: [table.userId],
			foreignColumns: [dataCrispyUser.id],
			name: "data-crispy_connection_userId_data-crispy_user_id_fk"
		}),
]);

export const dataCrispyUser = pgTable("data-crispy_user", {
	id: varchar({ length: 255 }).primaryKey().notNull(),
	name: varchar({ length: 255 }),
	email: varchar({ length: 255 }).notNull(),
	emailVerified: timestamp({ withTimezone: true, mode: 'string' }).default(sql`CURRENT_TIMESTAMP`),
	image: varchar({ length: 255 }),
	password: varchar({ length: 255 }),
});

export const dataCrispyVerificationToken = pgTable("data-crispy_verification_token", {
	identifier: varchar({ length: 255 }).notNull(),
	token: varchar({ length: 255 }).notNull(),
	expires: timestamp({ withTimezone: true, mode: 'string' }).notNull(),
}, (table) => [
	primaryKey({ columns: [table.identifier, table.token], name: "data-crispy_verification_token_identifier_token_pk"}),
]);

export const dataCrispyAccount = pgTable("data-crispy_account", {
	userId: varchar({ length: 255 }).notNull(),
	type: varchar({ length: 255 }).notNull(),
	provider: varchar({ length: 255 }).notNull(),
	providerAccountId: varchar({ length: 255 }).notNull(),
	refreshToken: text("refresh_token"),
	accessToken: text("access_token"),
	expiresAt: integer("expires_at"),
	tokenType: varchar("token_type", { length: 255 }),
	scope: varchar({ length: 255 }),
	idToken: text("id_token"),
	sessionState: varchar("session_state", { length: 255 }),
}, (table) => [
	index("account_user_id_idx").using("btree", table.userId.asc().nullsLast().op("text_ops")),
	foreignKey({
			columns: [table.userId],
			foreignColumns: [dataCrispyUser.id],
			name: "data-crispy_account_userId_data-crispy_user_id_fk"
		}),
	primaryKey({ columns: [table.provider, table.providerAccountId], name: "data-crispy_account_provider_providerAccountId_pk"}),
]);
