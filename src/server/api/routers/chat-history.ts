import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { createTRPCRouter, protectedProcedure } from "~/server/api/trpc";
import { chats, connections, messages, userUsage } from "~/server/db/schema";

export const chatHistoryRouter = createTRPCRouter({
    // Get a specific chat with its messages
    getChat: protectedProcedure
        .input(z.object({ chatId: z.string() }))
        .query(async ({ ctx, input }) => {
            const userId = ctx.session.user.id;

            // Verify the chat belongs to the user
            const chat = await ctx.db.query.chats.findFirst({
                where: and(eq(chats.id, input.chatId), eq(chats.userId, userId)),
            });

            if (!chat) {
                throw new Error("Chat not found or unauthorized");
            }

            // Fetch all messages for this chat
            const chatMessages = await ctx.db
                .select({
                    id: messages.id,
                    chatId: messages.chatId,
                    role: messages.role,
                    msgText: messages.msgText,
                    generatedInsights: messages.generatedInsights,
                    responseData: messages.responseData,
                    createdAt: messages.createdAt,
                })
                .from(messages)
                .where(eq(messages.chatId, input.chatId))
                .orderBy(desc(messages.createdAt));

            // Reverse to get chronological order (oldest first)
            chatMessages.reverse();

            return {
                chat,
                messages: chatMessages,
            };
        }),

    // Get all chats for the current user
    getUserChats: protectedProcedure.query(async ({ ctx }) => {
        const userId = ctx.session.user.id;

        const userChats = await ctx.db.query.chats.findMany({
            where: eq(chats.userId, userId),
            orderBy: [desc(chats.updatedAt)],
            with: {
                messages: {
                    orderBy: [desc(messages.createdAt)],
                    limit: 1, // Get only the last message for preview
                },
            },
        });

        return userChats;
    }),

    // Create a new chat
    createChat: protectedProcedure
        .input(z.object({ title: z.string().max(500).optional() }))
        .mutation(async ({ ctx, input }) => {
            const userId = ctx.session.user.id;

            const [newChat] = await ctx.db
                .insert(chats)
                .values({
                    userId,
                    title: input.title,
                })
                .returning();

            return newChat;
        }),

    // Delete a chat (messages will be cascade deleted)
    deleteChat: protectedProcedure
        .input(z.object({ chatId: z.string() }))
        .mutation(async ({ ctx, input }) => {
            const userId = ctx.session.user.id;

            // Verify ownership before deleting
            const chat = await ctx.db.query.chats.findFirst({
                where: and(eq(chats.id, input.chatId), eq(chats.userId, userId)),
            });

            if (!chat) {
                throw new Error("Chat not found or unauthorized");
            }

            await ctx.db.delete(chats).where(eq(chats.id, input.chatId));

            return { success: true };
        }),

    // Update chat title
    updateChatTitle: protectedProcedure
        .input(z.object({ chatId: z.string(), title: z.string().max(500) }))
        .mutation(async ({ ctx, input }) => {
            const userId = ctx.session.user.id;

            // Verify ownership before updating
            const chat = await ctx.db.query.chats.findFirst({
                where: and(eq(chats.id, input.chatId), eq(chats.userId, userId)),
            });

            if (!chat) {
                throw new Error("Chat not found or unauthorized");
            }

            const [updatedChat] = await ctx.db
                .update(chats)
                .set({ title: input.title, updatedAt: new Date() })
                .where(eq(chats.id, input.chatId))
                .returning();

            return updatedChat;
        }),

    // Get user usage statistics
    getUserUsage: protectedProcedure.query(async ({ ctx }) => {
        const userId = ctx.session.user.id;
        const today = new Date().toISOString().split('T')[0]!; // YYYY-MM-DD format

        // Get today's chat usage
        const todayUsage = await ctx.db
            .select({ chatMessages: userUsage.chatMessages })
            .from(userUsage)
            .where(and(
                eq(userUsage.userId, userId),
                eq(userUsage.date, today)
            ))
            .limit(1);

        const chatMessagesToday = todayUsage[0]?.chatMessages ?? 0;

        // Get total connections
        const userConnections = await ctx.db.query.connections.findMany({
            where: eq(connections.userId, userId),
        });

        return {
            chatMessagesToday,
            totalConnections: userConnections.length,
            tier: ctx.session.user.tier,
        };
    }),
});
