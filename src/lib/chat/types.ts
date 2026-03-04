// The backend response structure
export type ChatResponse = {
  chatId?: string;
  msgText: string;
  generatedInsights?: string;
  data: Array<{
    dataType: string;
    chartTitle: string;
    data: Record<string, unknown>[];
  }>;
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  steps?: string[];
};

// Message structure for displaying in the chat history
export interface Message {
  id: string;
  content: string;
  role: "user" | "assistant";
  timestamp: Date;
}

// Chat mutation input type
export interface ChatMutationInput {
  message: string;
  chatId?: string;
}
