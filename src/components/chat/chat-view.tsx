"use client";

import { Database, Send } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import type { KeyboardEvent } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Streamdown } from "streamdown";
import { toast } from "sonner";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { useChatMutation } from "~/hooks/use-chat-mutation";
import { useChat } from "~/lib/chat/chat-context";
import type { Message } from "~/lib/chat/types";
import { useData } from "~/lib/data-context";
import { api } from "~/trpc/react";
import { AIThinkingIndicator } from "./ai-thinking-indicator";
import { AnalysisContent } from "./analysis-content";

const recommendedPrompts = [
  "Show me sales data for the last quarter",
  "Analyze customer demographics",
  "Create a chart of monthly revenue trends",
  "Find top performing products",
  "Generate a report on user engagement",
];

export function ChatView() {
  const params = useParams<{ chatId: string }>();
  const router = useRouter();
  const chatId = params.chatId;

  const {
    messages,
    setMessages,
    isLoading,
    setIsLoading,
    setLatestResponse,
    latestResponse,
    aiStatus,
    setAiStatus,
  } = useChat();
  const { setData } = useData();

  const [inputValue, setInputValue] = useState("");
  const messagesEndRef = useRef<HTMLDivElement>(null);

  // Check if user has any data connections
  const { data: connectionList } = api.connections.list.useQuery();
  const hasConnections = (connectionList?.length ?? 0) > 0;

  const chatMutation = useChatMutation((status) => {
    setAiStatus(status);
  });

  // Load chat history with caching
  const { data: chatData, isLoading: isLoadingHistory } =
    api.chatHistory.getChat.useQuery(
      { chatId },
      {
        enabled: !!chatId && chatId !== "new",
        staleTime: 5 * 60 * 1000,
        gcTime: 30 * 60 * 1000,
        refetchOnWindowFocus: false,
      },
    );

  // Memoize loaded messages
  const loadedMessages = useMemo((): Message[] | null => {
    if (!chatData?.messages) return null;
    return chatData.messages.map((msg) => ({
      id: msg.id,
      content: msg.msgText ?? "",
      role: msg.role as "user" | "assistant",
      timestamp: new Date(msg.createdAt),
    }));
  }, [chatData?.messages]);

  // Memoize the last assistant message data
  const lastAssistantData = useMemo(() => {
    if (!chatData?.messages) return null;
    const lastAssistantMessage = chatData.messages
      .filter((msg) => msg.role === "assistant")
      .pop();
    if (
      lastAssistantMessage?.msgText &&
      lastAssistantMessage?.responseData !== null &&
      lastAssistantMessage?.responseData !== undefined
    ) {
      return {
        responseData: lastAssistantMessage.responseData,
        msgText: lastAssistantMessage.msgText,
        generatedInsights: lastAssistantMessage.generatedInsights ?? "",
      };
    }
    return null;
  }, [chatData?.messages]);

  // Update messages when loadedMessages changes
  useEffect(() => {
    if (loadedMessages) {
      setMessages(loadedMessages);
    }
  }, [loadedMessages, setMessages]);

  // Update data context when lastAssistantData changes
  useEffect(() => {
    if (
      lastAssistantData?.responseData &&
      typeof lastAssistantData.responseData === "object"
    ) {
      if (Array.isArray(lastAssistantData.responseData)) {
        (
          lastAssistantData.responseData as Array<{
            dataType: string;
            chartTitle: string;
            data: Record<string, unknown>[];
          }>
        ).forEach((item) => {
          if (item.dataType && Array.isArray(item.data)) {
            setData(item.dataType, item.data);
          }
        });
      } else {
        Object.entries(
          lastAssistantData.responseData as Record<
            string,
            Record<string, unknown>[]
          >,
        ).forEach(([key, data]) => {
          const typedData = Array.isArray(data) ? data : [];
          setData(key, typedData);
        });
      }
    }
  }, [lastAssistantData, setData]);

  // Update latest response when lastAssistantData changes
  useEffect(() => {
    if (lastAssistantData) {
      let transformedData: Array<{
        dataType: string;
        chartTitle: string;
        data: Record<string, unknown>[];
      }>;

      if (Array.isArray(lastAssistantData.responseData)) {
        transformedData = (
          lastAssistantData.responseData as Array<{
            dataType?: string;
            chartTitle?: string;
            data?: Record<string, unknown>[];
          }>
        ).map((item) => ({
          dataType: item.dataType ?? "unknown",
          chartTitle: item.chartTitle ?? "",
          data: Array.isArray(item.data) ? item.data : [],
        }));
      } else {
        transformedData = Object.entries(
          lastAssistantData.responseData as Record<
            string,
            Record<string, unknown>[]
          >,
        ).map(([dataType, data]) => ({
          dataType,
          chartTitle: "",
          data: Array.isArray(data) ? data : [],
        }));
      }

      setLatestResponse({
        msgText: lastAssistantData.msgText,
        generatedInsights: lastAssistantData.generatedInsights,
        data: transformedData,
      });
    }
  }, [lastAssistantData, setLatestResponse]);

  // Auto-scroll to bottom on new messages
  const scrollToBottom = useCallback(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, []);

  useEffect(() => {
    scrollToBottom();
  }, [messages.length, isLoading, scrollToBottom]);

  const handleSend = async () => {
    if (!inputValue.trim() || isLoading || chatMutation.isPending) return;

    const userMessage: Message = {
      id: crypto.randomUUID(),
      content: inputValue,
      role: "user",
      timestamp: new Date(),
    };

    // Optimistic update
    setMessages((prev: Message[]) => [...prev, userMessage]);
    const previousMessages = [...messages];
    const messageToSend = inputValue;
    setInputValue("");
    setIsLoading(true);
    setLatestResponse(null);
    setAiStatus("");

    try {
      const result = await chatMutation.mutateAsync({
        message: messageToSend,
        chatId,
      });

      if (chatId === "new" && result.chatId) {
        router.replace(`/chat/${result.chatId}`);
      }

      result.data.forEach((dataItem) => {
        setData(dataItem.dataType, dataItem.data);
      });

      const aiMessage: Message = {
        id: crypto.randomUUID(),
        content: result.msgText,
        role: "assistant",
        timestamp: new Date(),
      };
      setMessages((prev: Message[]) => [...prev, aiMessage]);

      setLatestResponse({
        ...result,
        data: result.data,
      });
    } catch (error) {
      console.error("Chat error:", error);
      // Rollback optimistic update
      setMessages(previousMessages);
      setInputValue(messageToSend);
      toast.error("Failed to send message. Please try again.");
      setLatestResponse(null);
    } finally {
      setIsLoading(false);
      setAiStatus("");
      localStorage.removeItem(`chat-loading-${chatId}`);
    }
  };

  const handleKeyPress = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void handleSend();
    }
  };

  const handlePromptClick = (prompt: string) => {
    setInputValue(prompt);
  };

  const isWelcomeScreen =
    messages.length === 0 && !isLoading && !chatMutation.isPending;

  return (
    <div className="flex h-full flex-col">
      <div className="flex-1 space-y-6 overflow-y-auto p-4">
        {isLoadingHistory ? (
          <div className="flex h-full items-center justify-center">
            <p>Loading chat history...</p>
          </div>
        ) : isWelcomeScreen ? (
          <div className="flex h-full flex-col items-center justify-center space-y-8 px-4">
            <div className="text-center">
              <h2 className="mb-2 text-3xl font-bold text-foreground">
                Welcome to Crispy Chat
              </h2>
              <p className="text-lg text-muted-foreground">
                Ask questions about your data and get instant insights
              </p>
            </div>

            {!hasConnections ? (
              <div className="w-full max-w-md text-center">
                <div className="rounded-xl border border-dashed border-border bg-card p-8 shadow-sm">
                  <Database className="mx-auto mb-4 h-12 w-12 text-muted-foreground" />
                  <h3 className="mb-2 text-lg font-semibold text-foreground">
                    Connect a data source
                  </h3>
                  <p className="mb-6 text-sm text-muted-foreground">
                    To start analyzing your data, connect at least one data
                    source first.
                  </p>
                  <Link href="/connections">
                    <Button size="lg" className="w-full">
                      Go to Connectors
                    </Button>
                  </Link>
                </div>
              </div>
            ) : (
              <>
                <div className="w-full max-w-2xl">
                  <div className="flex items-center gap-2 rounded-xl border bg-card p-2 shadow-sm">
                    <Input
                      value={inputValue}
                      onChange={(e) => setInputValue(e.target.value)}
                      onKeyDown={handleKeyPress}
                      placeholder="Ask a question about your data..."
                      className="flex-1 border-0 text-lg focus-visible:ring-0"
                      disabled={isLoading || chatMutation.isPending}
                    />
                    <Button
                      onClick={handleSend}
                      disabled={
                        !inputValue.trim() ||
                        isLoading ||
                        chatMutation.isPending
                      }
                      size="lg"
                    >
                      <Send className="h-4 w-4" />
                    </Button>
                  </div>
                </div>

                <div className="w-full max-w-2xl">
                  <p className="mb-4 text-center text-sm text-muted-foreground">
                    Try these example questions:
                  </p>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {recommendedPrompts.map((prompt, index) => (
                      <button
                        key={index}
                        onClick={() => handlePromptClick(prompt)}
                        className="group rounded-xl border bg-card p-4 text-left shadow-sm transition-all duration-200 hover:border-primary/30 hover:shadow-md"
                      >
                        <p className="text-foreground transition-colors group-hover:text-foreground">
                          {prompt}
                        </p>
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>
        ) : (
          messages.map((message, msgIndex) => {
            const isLastAssistantMessage =
              message.role === "assistant" &&
              msgIndex === messages.length - 1 &&
              latestResponse;

            return (
              <div
                key={message.id}
                className={`flex items-start gap-3 ${
                  message.role === "user" ? "flex-row-reverse" : ""
                }`}
              >
                <div
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full font-semibold ${
                    message.role === "user"
                      ? "bg-primary text-white"
                      : "bg-muted text-foreground"
                  }`}
                >
                  {message.role === "user" ? "U" : "AI"}
                </div>
                <div
                  className={`w-full max-w-xs rounded-lg px-4 py-3 shadow-sm lg:max-w-3xl ${
                    message.role === "user"
                      ? "bg-primary text-white"
                      : "border bg-card text-card-foreground"
                  }`}
                >
                  <Streamdown>{message.content}</Streamdown>
                  {isLastAssistantMessage && (
                    <div className="lg:hidden">
                      <AnalysisContent response={latestResponse} />
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}
        {(isLoading || chatMutation.isPending) && (
          <AIThinkingIndicator status={aiStatus} />
        )}
        <div ref={messagesEndRef} />
      </div>
      {!isWelcomeScreen && (
        <div className="border-t bg-card p-4">
          {!hasConnections && (
            <p className="mb-2 text-center text-xs text-amber-600">
              No data sources connected.{" "}
              <Link
                href="/connections"
                className="underline hover:text-amber-700"
              >
                Connect one
              </Link>{" "}
              to start analyzing data.
            </p>
          )}
          <div className="flex items-center gap-2">
            <Input
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              onKeyDown={handleKeyPress}
              placeholder={
                hasConnections
                  ? "Ask a question..."
                  : "Connect a data source first..."
              }
              className="flex-1 rounded-xl"
              disabled={
                isLoading || chatMutation.isPending || !hasConnections
              }
            />
            <Button
              onClick={handleSend}
              disabled={
                !inputValue.trim() ||
                isLoading ||
                chatMutation.isPending ||
                !hasConnections
              }
              className="rounded-xl"
            >
              <Send className="h-4 w-4" />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
