import { desc, eq, gte } from "drizzle-orm";
import { db } from "~/server/db";
import { messages as messagesTable } from "~/server/db/schema";

export class MemoryDebugger {
    static async getConversationStats(chatId: string) {
        const allMessages = await db.query.messages.findMany({
            where: eq(messagesTable.chatId, chatId),
            orderBy: [desc(messagesTable.createdAt)],
        });

        const totalMessages = allMessages.length;
        const contextualMessages = allMessages.filter(msg => msg.isContextual === true).length;
        const messagesWithData = allMessages.filter(msg => msg.data && Array.isArray(msg.data) && msg.data.length > 0).length;
        const assistantMessages = allMessages.filter(msg => msg.role === 'assistant').length;

        return {
            chatId,
            totalMessages,
            contextualMessages,
            messagesWithData,
            assistantMessages,
            memoryEfficiency: totalMessages > 0 ? (contextualMessages / totalMessages * 100).toFixed(1) + '%' : '0%',
            lastMessage: allMessages[0] ? {
                role: allMessages[0].role,
                isContextual: allMessages[0].isContextual,
                hasData: !!allMessages[0].data,
                createdAt: allMessages[0].createdAt,
            } : null,
        };
    }

    static async getGlobalMemoryStats() {
        // Get stats for all messages in the last 24 hours
        const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);

        const recentMessages = await db.query.messages.findMany({
            where: gte(messagesTable.createdAt, oneDayAgo),
        });

        const totalMessages = recentMessages.length;
        const contextualMessages = recentMessages.filter(msg => msg.isContextual === true).length;
        const assistantMessages = recentMessages.filter(msg => msg.role === 'assistant').length;
        const messagesWithQueries = recentMessages.filter(msg => msg.query && msg.query.length > 0).length;

        // Calculate estimated query savings
        const potentialQueries = assistantMessages;
        const actualQueries = messagesWithQueries;
        const savedQueries = Math.max(0, potentialQueries - actualQueries);

        return {
            timeWindow: '24 hours',
            totalMessages,
            contextualMessages,
            assistantMessages,
            messagesWithQueries,
            savedQueries,
            memoryEfficiency: assistantMessages > 0 ? (contextualMessages / assistantMessages * 100).toFixed(1) + '%' : '0%',
            querySavings: potentialQueries > 0 ? (savedQueries / potentialQueries * 100).toFixed(1) + '%' : '0%',
        };
    }

    static async analyzeConversationFlow(chatId: string) {
        const chatMessages = await db.query.messages.findMany({
            where: eq(messagesTable.chatId, chatId),
            orderBy: [messagesTable.createdAt],
        });

        const flow = chatMessages.map((msg, index) => ({
            sequence: index + 1,
            role: msg.role,
            isContextual: msg.isContextual,
            hasData: !!msg.data,
            hasQuery: !!msg.query,
            timestamp: msg.createdAt,
            contentPreview: msg.content.slice(0, 50) + (msg.content.length > 50 ? '...' : ''),
        }));

        // Analyze patterns
        const contextualSequences: Array<{
            start: number;
            dataProvider: typeof flow[0];
            followUps: typeof flow;
        }> = [];

        let currentSequence: {
            start: number;
            dataProvider: typeof flow[0];
            followUps: typeof flow;
        } | null = null;

        for (const msg of flow) {
            if (msg.role === 'assistant' && msg.hasData && !msg.isContextual) {
                // Start of potential contextual sequence
                currentSequence = { start: msg.sequence, dataProvider: msg, followUps: [] };
            } else if (msg.role === 'assistant' && msg.isContextual && currentSequence) {
                // Contextual response
                currentSequence.followUps.push(msg);
            } else if (msg.role === 'user' && currentSequence && currentSequence.followUps.length > 0) {
                // End sequence and add to results
                contextualSequences.push({ ...currentSequence });
                currentSequence = null;
            }
        }

        return {
            chatId,
            totalTurns: Math.floor(flow.length / 2), // Approximate conversation turns
            conversationFlow: flow,
            contextualSequences,
            patterns: {
                avgContextualFollowUps: contextualSequences.length > 0
                    ? (contextualSequences.reduce((sum, seq) => sum + seq.followUps.length, 0) / contextualSequences.length).toFixed(1)
                    : '0',
                longestContextualSequence: contextualSequences.length > 0
                    ? Math.max(...contextualSequences.map(seq => seq.followUps.length))
                    : 0,
            },
        };
    }

    static logMemoryEvent(eventType: 'context_detected' | 'context_used' | 'context_fallback', details: Record<string, unknown>) {
        console.log(`[Memory] ${eventType.toUpperCase()}:`, {
            timestamp: new Date().toISOString(),
            ...details,
        });
    }
}

// Helper function for development/debugging
export async function debugConversation(chatId: string) {
    console.log('=== Conversation Memory Debug ===');

    const stats = await MemoryDebugger.getConversationStats(chatId);
    console.log('Stats:', stats);

    const flow = await MemoryDebugger.analyzeConversationFlow(chatId);
    console.log('Flow Analysis:', flow);

    return { stats, flow };
}

export async function debugGlobalMemory() {
    console.log('=== Global Memory Debug ===');

    const globalStats = await MemoryDebugger.getGlobalMemoryStats();
    console.log('Global Stats:', globalStats);

    return globalStats;
}