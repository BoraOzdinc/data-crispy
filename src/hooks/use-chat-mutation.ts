import { useMutation } from "@tanstack/react-query";
import type { ChatMutationInput, ChatResponse } from "~/lib/chat/types";

export function useChatMutation(onStatusUpdate?: (status: string) => void) {
  return useMutation({
    mutationFn: async ({
      message,
      chatId,
    }: ChatMutationInput): Promise<ChatResponse> => {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message,
          chatId: chatId === "new" ? undefined : chatId,
        }),
      });

      if (!response.ok) {
        const errorBody = await response.text();
        throw new Error(`Request failed: ${response.status} ${errorBody}`);
      }

      const newChatId = response.headers.get("X-Chat-Id");

      const reader = response.body?.getReader();
      if (!reader) {
        throw new Error("No response body");
      }

      const decoder = new TextDecoder();
      let buffer = "";
      let finalResult: ChatResponse | null = null;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });

        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";

        for (const line of lines) {
          if (!line.trim()) continue;
          try {
            const event = JSON.parse(line) as {
              type: string;
              message?: string;
              data?: ChatResponse;
            };
            if (event.type === "status" && event.message) {
              onStatusUpdate?.(event.message);
            } else if (event.type === "result" && event.data) {
              finalResult = event.data;
            }
          } catch {
            // Skip malformed lines
          }
        }
      }

      // Process any remaining buffer
      if (buffer.trim()) {
        try {
          const event = JSON.parse(buffer) as {
            type: string;
            message?: string;
            data?: ChatResponse;
          };
          if (event.type === "result" && event.data) {
            finalResult = event.data;
          }
        } catch {
          // Skip
        }
      }

      if (!finalResult) {
        throw new Error("No result received from AI");
      }

      if (newChatId) {
        return { ...finalResult, chatId: newChatId };
      }

      return finalResult;
    },
  });
}
