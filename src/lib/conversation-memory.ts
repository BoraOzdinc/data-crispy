import { desc, eq } from "drizzle-orm";
import { db } from "~/server/db";
import { messages } from "~/server/db/schema";

interface ConversationContext {
    recentMessages: Array<{
        role: string;
        content: string;
        streamdown?: string;
        data?: Record<string, unknown>[];
        createdAt: Date;
    }>;
    lastInsight?: {
        streamdown: string;
        data: Record<string, unknown>[];
        query: string;
        sourceResults: Record<string, unknown>[];
    };
    conversationSummary?: string;
}

export type { ConversationContext };

export class ConversationMemory {
    private readonly MAX_CONTEXT_MESSAGES = 10;
    private readonly CONTEXT_WINDOW_HOURS = 24;

    async getConversationContext(chatId: string): Promise<ConversationContext> {
        // Get recent messages from this chat
        const recentMessages = await db.query.messages.findMany({
            where: eq(messages.chatId, chatId),
            orderBy: [desc(messages.createdAt)],
            limit: this.MAX_CONTEXT_MESSAGES,
        });

        // Find the most recent assistant message with insights
        const lastInsightMessage = recentMessages.find(
            msg => msg.role === 'assistant' && msg.streamdown && msg.data
        );

        const context: ConversationContext = {
            recentMessages: recentMessages.reverse().map(msg => ({
                role: msg.role,
                content: msg.content,
                streamdown: msg.streamdown ?? undefined,
                data: Array.isArray(msg.data) ? msg.data as Record<string, unknown>[] : undefined,
                createdAt: msg.createdAt,
            })),
        };

        if (lastInsightMessage) {
            context.lastInsight = {
                streamdown: lastInsightMessage.streamdown!,
                data: Array.isArray(lastInsightMessage.data) ? lastInsightMessage.data as Record<string, unknown>[] : [],
                query: lastInsightMessage.query ?? '',
                sourceResults: Array.isArray(lastInsightMessage.sourceResults) ? lastInsightMessage.sourceResults as Record<string, unknown>[] : [],
            };
        }

        return context;
    }

    async isContextualQuestion(
        question: string,
        context: ConversationContext
    ): Promise<boolean> {
        // Check if the question refers to previous conversation
        const contextualIndicators = [
            // Reference to previous data
            /\b(this|that|these|those)\s+(data|chart|table|result|insight|analysis)/i,
            /\b(above|previous|earlier|last)\s+(analysis|query|result|chart|table|data)/i,

            // Follow-up patterns
            /^(what about|how about|can you|could you|tell me about)/i,
            /\b(also|additionally|furthermore|moreover)\b/i,

            // Reference words (when context exists)
            /^(it|they|them)\b/i,

            // Comparison requests
            /\b(compare|vs|versus|difference|similar|contrast)/i,

            // Drill-down requests
            /\b(break\s*down|breakdown|detail|expand|explain|show\s*me\s*more)/i,

            // Time-based follow-ups
            /\b(trend|over\s*time|timeline|history|change|growth)/i,

            // Filter/segment requests
            /\b(filter|segment|by\s+category|by\s+type|group\s+by)/i,

            // Specific metric requests
            /\b(percentage|percent|rate|ratio|proportion)/i,

            // Visual requests
            /\b(chart|graph|plot|visualize|show)/i,
        ];

        const hasContextualIndicators = contextualIndicators.some(pattern =>
            pattern.test(question)
        );

        // Also check if question is very short (likely contextual)
        const isShortQuestion = question.trim().split(' ').length <= 5;

        // Check if we have recent conversation history
        const hasRecentContext = context.recentMessages.length > 1;

        // Check for question words that often indicate new queries
        const newQueryIndicators = [
            /^(show\s+me|get\s+me|find|fetch|pull|retrieve)\s+(?!more|detail)/i,
            /\b(from|in)\s+(google|facebook|linkedin|stripe|salesforce)/i,
            /\b(last\s+\d+|past\s+\d+|this\s+month|this\s+year|yesterday|today)/i,
        ];

        const indicatesNewQuery = newQueryIndicators.some(pattern =>
            pattern.test(question)
        );

        // Return true if contextual indicators exist and it's not clearly a new query
        return (hasContextualIndicators || (isShortQuestion && hasRecentContext)) && !indicatesNewQuery;
    }

    formatContextForAI(context: ConversationContext): string {
        let contextPrompt = '';

        if (context.recentMessages.length > 0) {
            contextPrompt += '\n**CONVERSATION HISTORY:**\n';
            context.recentMessages.slice(-6).forEach((msg) => {
                contextPrompt += `${msg.role.toUpperCase()}: ${msg.content}\n`;
            });
        }

        if (context.lastInsight) {
            contextPrompt += '\n**MOST RECENT ANALYSIS:**\n';
            contextPrompt += `Query: ${context.lastInsight.query.slice(0, 200)}...\n`;
            contextPrompt += `Data Rows: ${context.lastInsight.data?.length || 0}\n`;

            if (context.lastInsight.data && context.lastInsight.data.length > 0) {
                contextPrompt += `Sample Data: ${JSON.stringify(context.lastInsight.data.slice(0, 3), null, 2)}\n`;
            }

            contextPrompt += `Previous Insights: ${context.lastInsight.streamdown.slice(0, 500)}...\n`;
        }

        return contextPrompt;
    }
}

export const conversationMemory = new ConversationMemory();