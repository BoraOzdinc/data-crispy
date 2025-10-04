import type { GoogleGenerativeAI } from "@google/generative-ai";
import type { ConversationContext } from "./conversation-memory";

export class ContextualResponseGenerator {
    constructor(private genAI: GoogleGenerativeAI) { }

    async generateContextualResponse(
        question: string,
        context: ConversationContext
    ): Promise<{
        requiresNewQuery: boolean;
        reasoning?: string;
    }> {
        const contextPrompt = `You are an AI analyst helping determine if a follow-up question can be answered using existing data.

**CURRENT QUESTION:** "${question}"

**AVAILABLE CONTEXT:**
${this.formatContext(context)}

**INSTRUCTIONS:**
Analyze if the current question can be answered using the existing data from the previous analysis.

**RESPONSE FORMAT:**
Respond with a JSON object containing:
- "canAnswerWithExistingData": boolean (true if existing data is sufficient)
- "requiresNewQuery": boolean (true if new data/queries are needed)
- "reasoning": string (brief explanation of your decision)

**Guidelines for "canAnswerWithExistingData":**
- TRUE if: Question asks for breakdowns, filters, comparisons, trends, or different visualizations of existing data
- FALSE if: Question asks for data from different time periods, different metrics, or different data sources

Answer:`;

        try {
            const model = this.genAI.getGenerativeModel({
                model: "gemini-flash-latest", // Use fast model for quick decision
                generationConfig: { responseMimeType: "application/json" }
            });

            const result = await model.generateContent(contextPrompt);
            const responseText = result.response.text();
            const response = JSON.parse(responseText) as {
                canAnswerWithExistingData: boolean;
                requiresNewQuery: boolean;
                reasoning: string;
            };

            console.log('[ContextualResponse] Decision:', {
                canAnswer: response.canAnswerWithExistingData,
                reasoning: response.reasoning,
            });

            return {
                requiresNewQuery: response.requiresNewQuery,
                reasoning: response.reasoning,
            };
        } catch (error) {
            console.error('Error in contextual response analysis:', error);
            // Default to requiring new query if analysis fails
            return {
                requiresNewQuery: true,
                reasoning: 'Failed to analyze context - defaulting to new query',
            };
        }
    }

    private formatContext(context: ConversationContext): string {
        let formatted = '';

        if (context.recentMessages.length > 0) {
            formatted += 'Recent Conversation:\n';
            context.recentMessages.slice(-4).forEach((msg: {
                role: string;
                content: string;
                streamdown?: string;
                data?: Record<string, unknown>[];
                createdAt: Date;
            }) => {
                formatted += `${msg.role}: ${msg.content}\n`;
            });
        }

        if (context.lastInsight) {
            formatted += '\nMost Recent Data Analysis:\n';
            formatted += `Data: ${context.lastInsight.data?.length ?? 0} rows\n`;
            if (context.lastInsight.data && context.lastInsight.data.length > 0) {
                formatted += `Sample Data: ${JSON.stringify(context.lastInsight.data.slice(0, 5), null, 2)}\n`;
            }
            formatted += `Previous Insights: ${context.lastInsight.streamdown}\n`;
            if (context.lastInsight.query) {
                formatted += `SQL Query Used: ${context.lastInsight.query}\n`;
            }
        }

        return formatted;
    }
}