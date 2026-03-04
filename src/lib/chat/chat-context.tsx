"use client";

import type { ReactNode } from "react";
import { createContext, useContext, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import type { ChatResponse, Message } from "./types";

interface ChatContextType {
  messages: Message[];
  setMessages: React.Dispatch<React.SetStateAction<Message[]>>;
  isLoading: boolean;
  setIsLoading: React.Dispatch<React.SetStateAction<boolean>>;
  latestResponse: ChatResponse | null;
  setLatestResponse: React.Dispatch<React.SetStateAction<ChatResponse | null>>;
  aiStatus: string;
  setAiStatus: React.Dispatch<React.SetStateAction<string>>;
}

const ChatContext = createContext<ChatContextType | undefined>(undefined);

export function useChat() {
  const context = useContext(ChatContext);
  if (!context) throw new Error("useChat must be used within a ChatProvider");
  return context;
}

export function ChatProvider({ children }: { children: ReactNode }) {
  const params = useParams<{ chatId: string }>();
  const chatId = params.chatId;
  const [messages, setMessages] = useState<Message[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [latestResponse, setLatestResponse] = useState<ChatResponse | null>(
    null,
  );
  const [aiStatus, setAiStatus] = useState("");

  // Persist loading state across tab switches with expiration
  useEffect(() => {
    const storedData = localStorage.getItem(`chat-loading-${chatId}`);
    if (storedData) {
      try {
        const parsed = JSON.parse(storedData) as {
          isLoading: boolean;
          timestamp: number;
        };
        const { isLoading: storedLoading, timestamp } = parsed;
        const now = Date.now();
        if (storedLoading && now - timestamp < 5 * 60 * 1000) {
          setIsLoading(true);
        } else {
          localStorage.removeItem(`chat-loading-${chatId}`);
        }
      } catch {
        localStorage.removeItem(`chat-loading-${chatId}`);
      }
    }
  }, [chatId]);

  useEffect(() => {
    if (isLoading) {
      localStorage.setItem(
        `chat-loading-${chatId}`,
        JSON.stringify({
          isLoading: true,
          timestamp: Date.now(),
        }),
      );
    } else {
      localStorage.removeItem(`chat-loading-${chatId}`);
    }
  }, [isLoading, chatId]);

  return (
    <ChatContext.Provider
      value={{
        messages,
        setMessages,
        isLoading,
        setIsLoading,
        latestResponse,
        setLatestResponse,
        aiStatus,
        setAiStatus,
      }}
    >
      {children}
    </ChatContext.Provider>
  );
}
