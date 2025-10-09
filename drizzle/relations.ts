import { relations } from "drizzle-orm/relations";
import { dataCrispyUser, dataCrispyChat, dataCrispyMessage, dataCrispyConnectorType, dataCrispyConnectorTypeSupportedFeature, dataCrispyConnectorTypeIcon, dataCrispySession, dataCrispyConnection, dataCrispyAccount } from "./schema";

export const dataCrispyChatRelations = relations(dataCrispyChat, ({one, many}) => ({
	dataCrispyUser: one(dataCrispyUser, {
		fields: [dataCrispyChat.userId],
		references: [dataCrispyUser.id]
	}),
	dataCrispyMessages: many(dataCrispyMessage),
}));

export const dataCrispyUserRelations = relations(dataCrispyUser, ({many}) => ({
	dataCrispyChats: many(dataCrispyChat),
	dataCrispySessions: many(dataCrispySession),
	dataCrispyConnections: many(dataCrispyConnection),
	dataCrispyAccounts: many(dataCrispyAccount),
}));

export const dataCrispyMessageRelations = relations(dataCrispyMessage, ({one}) => ({
	dataCrispyChat: one(dataCrispyChat, {
		fields: [dataCrispyMessage.chatId],
		references: [dataCrispyChat.id]
	}),
}));

export const dataCrispyConnectorTypeSupportedFeatureRelations = relations(dataCrispyConnectorTypeSupportedFeature, ({one}) => ({
	dataCrispyConnectorType: one(dataCrispyConnectorType, {
		fields: [dataCrispyConnectorTypeSupportedFeature.connectorTypeId],
		references: [dataCrispyConnectorType.id]
	}),
}));

export const dataCrispyConnectorTypeRelations = relations(dataCrispyConnectorType, ({many}) => ({
	dataCrispyConnectorTypeSupportedFeatures: many(dataCrispyConnectorTypeSupportedFeature),
	dataCrispyConnectorTypeIcons: many(dataCrispyConnectorTypeIcon),
}));

export const dataCrispyConnectorTypeIconRelations = relations(dataCrispyConnectorTypeIcon, ({one}) => ({
	dataCrispyConnectorType: one(dataCrispyConnectorType, {
		fields: [dataCrispyConnectorTypeIcon.connectorTypeId],
		references: [dataCrispyConnectorType.id]
	}),
}));

export const dataCrispySessionRelations = relations(dataCrispySession, ({one}) => ({
	dataCrispyUser: one(dataCrispyUser, {
		fields: [dataCrispySession.userId],
		references: [dataCrispyUser.id]
	}),
}));

export const dataCrispyConnectionRelations = relations(dataCrispyConnection, ({one}) => ({
	dataCrispyUser: one(dataCrispyUser, {
		fields: [dataCrispyConnection.userId],
		references: [dataCrispyUser.id]
	}),
}));

export const dataCrispyAccountRelations = relations(dataCrispyAccount, ({one}) => ({
	dataCrispyUser: one(dataCrispyUser, {
		fields: [dataCrispyAccount.userId],
		references: [dataCrispyUser.id]
	}),
}));