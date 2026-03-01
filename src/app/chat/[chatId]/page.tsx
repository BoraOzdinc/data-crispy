"use client";

import { useMutation } from "@tanstack/react-query";
import { Database, Send } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import type { KeyboardEvent, ReactNode } from "react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Streamdown } from "streamdown";
import { StreamdownChart } from "~/components/streamdown-chart";
import { StreamdownTable } from "~/components/streamdown-table";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Separator } from "~/components/ui/separator";
import { SidebarTrigger } from "~/components/ui/sidebar";
import { Skeleton } from "~/components/ui/skeleton";
import { DataProvider, useData } from "~/lib/data-context";
import { api } from "~/trpc/react";

// The backend response structure
type ChatResponse = {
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
interface Message {
  id: string;
  content: string;
  role: "user" | "assistant";
  timestamp: Date;
}

// Chat mutation input type
interface ChatMutationInput {
  message: string;
  chatId?: string;
}

// Custom hook for chat mutation with streaming status support
function useChatMutation(onStatusUpdate?: (status: string) => void) {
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

      // Read the streaming response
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

        // Process complete lines (newline-delimited JSON)
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? ""; // Keep incomplete line in buffer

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

// Component to render insights and visualizations
function AnalysisContent({ response }: { response: ChatResponse }) {
  return (
    <div className="mt-3 space-y-3">
      {/* Insights Section */}
      {response.generatedInsights && (
        <div className="rounded-lg border bg-gray-50 p-3">
          <h4 className="mb-2 text-xs font-semibold text-gray-700">
            Generated Insights
          </h4>
          <div className="prose prose-sm max-w-none text-xs">
            <Streamdown>{response.generatedInsights}</Streamdown>
          </div>
        </div>
      )}

      {/* Data Visualizations */}
      {response.data.map((dataItem, index) => {
        const { dataType, chartTitle, data: dataArray } = dataItem;

        if (!Array.isArray(dataArray) || dataArray.length === 0) {
          return null;
        }

        // Handle table data
        if (dataType === "table_data" || dataType === "final_data") {
          return (
            <div
              key={`${dataType}-${index}`}
              className="rounded-lg bg-white p-3 shadow-sm"
            >
              <StreamdownTable
                dataKey={dataType}
                data={dataArray}
                title={
                  chartTitle ||
                  (dataType === "table_data" ? "Data Table" : "Query Results")
                }
              />
            </div>
          );
        }

        // Handle chart data based on the dataType naming convention
        if (dataType.includes("chart_data")) {
          let chartType: "bar" | "line" | "pie" | "doughnut" = "bar";

          if (dataType.includes("pie")) {
            chartType = "pie";
          } else if (dataType.includes("line")) {
            chartType = "line";
          } else if (dataType.includes("doughnut")) {
            chartType = "doughnut";
          } else if (dataType.includes("bar")) {
            chartType = "bar";
          }

          // Try to infer appropriate fields from the data
          const sampleData = dataArray[0];
          if (sampleData && typeof sampleData === "object") {
            const fields = Object.keys(sampleData);

            // For pie/doughnut charts, we typically want a name/value pair
            if (chartType === "pie" || chartType === "doughnut") {
              const nameField =
                fields.find(
                  (f) =>
                    f.toLowerCase().includes("name") ||
                    f.toLowerCase().includes("category") ||
                    f.toLowerCase().includes("status") ||
                    f.toLowerCase().includes("type") ||
                    f.toLowerCase().includes("content") ||
                    f.toLowerCase().includes("post") ||
                    f.toLowerCase().includes("text") ||
                    f.toLowerCase().includes("title") ||
                    f.toLowerCase().includes("label"),
                ) ?? fields[0];

              const valueField = fields.find(
                (f) => f !== nameField && typeof sampleData[f] === "number",
              );

              if (nameField && valueField) {
                return (
                  <div
                    key={`${dataType}-${index}`}
                    className="rounded-lg bg-white p-3 shadow-sm"
                  >
                    <StreamdownChart
                      dataKey={dataType}
                      data={dataArray}
                      type={chartType}
                      title={chartTitle}
                      x-axis-field={nameField}
                      y-axis-fields={valueField}
                    />
                  </div>
                );
              }
            } else {
              // For line/bar charts, look for time/category fields for x-axis
              const xField =
                fields.find(
                  (f) =>
                    f.toLowerCase().includes("date") ||
                    f.toLowerCase().includes("time") ||
                    f.toLowerCase().includes("period") ||
                    f.toLowerCase().includes("month") ||
                    f.toLowerCase().includes("year") ||
                    f.toLowerCase().includes("category") ||
                    f.toLowerCase().includes("grouping") ||
                    f.toLowerCase().includes("channel") ||
                    f.toLowerCase().includes("name"),
                ) ?? fields[0];
              const yFields = fields.filter(
                (f) => f !== xField && typeof sampleData[f] === "number",
              );

              if (xField && yFields.length > 0) {
                return (
                  <div
                    key={`${dataType}-${index}`}
                    className="rounded-lg bg-white p-3 shadow-sm"
                  >
                    <StreamdownChart
                      dataKey={dataType}
                      data={dataArray}
                      type={chartType}
                      title={chartTitle}
                      x-axis-field={xField}
                      y-axis-fields={yFields.join(",")}
                      x-axis-title={xField
                        .replace(/_/g, " ")
                        .replace(/\b\w/g, (l) => l.toUpperCase())}
                      y-axis-title="Value"
                    />
                  </div>
                );
              }
            }
          }
        }

        // If it doesn't match any specific pattern, show as a table
        return (
          <div
            key={`${dataType}-${index}`}
            className="rounded-lg bg-white p-3 shadow-sm"
          >
            <StreamdownTable
              dataKey={dataType}
              data={dataArray}
              title={
                chartTitle ||
                dataType
                  .replace(/_/g, " ")
                  .replace(/\b\w/g, (l) => l.toUpperCase())
              }
            />
          </div>
        );
      })}
    </div>
  );
}

// Desktop-only Analysis Pane
function AnalysisPane() {
  const { latestResponse, isLoading } = useChat();

  if (isLoading && !latestResponse) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-[400px] w-full" />
        <div className="space-y-2">
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-4 w-1/2" />
        </div>
      </div>
    );
  }

  if (latestResponse) {
    const hasInsights = latestResponse.generatedInsights && latestResponse.generatedInsights.trim() !== "";
    const hasData = latestResponse.data.some(
      (d) => Array.isArray(d.data) && d.data.length > 0,
    );

    // If response has no insights and no data, show default empty state
    if (!hasInsights && !hasData) {
      return (
        <div className="flex h-full items-center justify-center text-center">
          <div>
            <h2 className="text-xl font-semibold text-gray-800">
              Analysis & Insights
            </h2>
            <p className="text-gray-600">
              Your generated insights, charts, and tables will appear here.
            </p>
          </div>
        </div>
      );
    }

    return (
      <div className="space-y-6">
        {/* Insights Section - only show when insights exist */}
        {hasInsights && (
          <div className="rounded-lg bg-white p-6 shadow-sm">
            <h3 className="mb-4 text-lg font-semibold text-gray-900">
              Generated Insights
            </h3>
            <div className="prose prose-sm max-w-none">
              <Streamdown>
                {latestResponse.generatedInsights!}
              </Streamdown>
            </div>
          </div>
        )}

        {/* Data Visualizations */}
        <div className="space-y-4">
          {latestResponse.data.map((dataItem, index) => {
            const { dataType, chartTitle, data: dataArray } = dataItem;

            if (!Array.isArray(dataArray) || dataArray.length === 0) {
              return null;
            }

            // Handle table data
            if (dataType === "table_data" || dataType === "final_data") {
              return (
                <div
                  key={`${dataType}-${index}`}
                  className="rounded-lg bg-white p-6 shadow-sm"
                >
                  <StreamdownTable
                    dataKey={dataType}
                    data={dataArray}
                    title={
                      chartTitle ||
                      (dataType === "table_data"
                        ? "Data Table"
                        : "Query Results")
                    }
                  />
                </div>
              );
            }

            // Handle chart data based on the dataType naming convention
            if (dataType.includes("chart_data")) {
              let chartType: "bar" | "line" | "pie" | "doughnut" = "bar";

              if (dataType.includes("pie")) {
                chartType = "pie";
              } else if (dataType.includes("line")) {
                chartType = "line";
              } else if (dataType.includes("doughnut")) {
                chartType = "doughnut";
              } else if (dataType.includes("bar")) {
                chartType = "bar";
              }

              // Try to infer appropriate fields from the data
              const sampleData = dataArray[0];
              if (sampleData && typeof sampleData === "object") {
                const fields = Object.keys(sampleData);

                // For pie/doughnut charts, we typically want a name/value pair
                if (chartType === "pie" || chartType === "doughnut") {
                  const nameField =
                    fields.find(
                      (f) =>
                        f.toLowerCase().includes("name") ||
                        f.toLowerCase().includes("category") ||
                        f.toLowerCase().includes("status") ||
                        f.toLowerCase().includes("type") ||
                        f.toLowerCase().includes("content") ||
                        f.toLowerCase().includes("post") ||
                        f.toLowerCase().includes("text") ||
                        f.toLowerCase().includes("title") ||
                        f.toLowerCase().includes("label"),
                    ) ?? fields[0];

                  const valueField = fields.find(
                    (f) => f !== nameField && typeof sampleData[f] === "number",
                  );

                  if (nameField && valueField) {
                    return (
                      <div
                        key={`${dataType}-${index}`}
                        className="rounded-lg bg-white p-6 shadow-sm"
                      >
                        <StreamdownChart
                          dataKey={dataType}
                          data={dataArray}
                          type={chartType}
                          title={chartTitle}
                          x-axis-field={nameField}
                          y-axis-fields={valueField}
                        />
                      </div>
                    );
                  }
                } else {
                  // For line/bar charts, look for time/category fields for x-axis
                  const xField =
                    fields.find(
                      (f) =>
                        f.toLowerCase().includes("date") ||
                        f.toLowerCase().includes("time") ||
                        f.toLowerCase().includes("period") ||
                        f.toLowerCase().includes("month") ||
                        f.toLowerCase().includes("year") ||
                        f.toLowerCase().includes("category") ||
                        f.toLowerCase().includes("grouping") ||
                        f.toLowerCase().includes("channel") ||
                        f.toLowerCase().includes("name"),
                    ) ?? fields[0];

                  const yFields = fields.filter(
                    (f) => f !== xField && typeof sampleData[f] === "number",
                  );

                  if (xField && yFields.length > 0) {
                    return (
                      <div
                        key={`${dataType}-${index}`}
                        className="rounded-lg bg-white p-6 shadow-sm"
                      >
                        <StreamdownChart
                          dataKey={dataType}
                          data={dataArray}
                          type={chartType}
                          title={chartTitle}
                          x-axis-field={xField}
                          y-axis-fields={yFields.join(",")}
                          x-axis-title={xField
                            .replace(/_/g, " ")
                            .replace(/\b\w/g, (l) => l.toUpperCase())}
                          y-axis-title="Value"
                        />
                      </div>
                    );
                  }
                }
              }
            }

            // If it doesn't match any specific pattern, show as a table
            return (
              <div
                key={`${dataType}-${index}`}
                className="rounded-lg bg-white p-6 shadow-sm"
              >
                <StreamdownTable
                  dataKey={dataType}
                  data={dataArray}
                  title={
                    chartTitle ||
                    dataType
                      .replace(/_/g, " ")
                      .replace(/\b\w/g, (l) => l.toUpperCase())
                  }
                />
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full items-center justify-center text-center">
      <div>
        <h2 className="text-xl font-semibold text-gray-800">
          Analysis & Insights
        </h2>
        <p className="text-gray-600">
          Your generated insights, charts, and tables will appear here.
        </p>
      </div>
    </div>
  );
}

// The main chat component
function ChatView() {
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

  // Check if user has any data connections
  const { data: connectionList } = api.connections.list.useQuery();
  const hasConnections = (connectionList?.length ?? 0) > 0;

  // Use the chat mutation hook with status callback
  const chatMutation = useChatMutation((status) => {
    setAiStatus(status);
  });

  // Load chat history
  const { data: chatData, isLoading: isLoadingHistory } =
    api.chatHistory.getChat.useQuery(
      { chatId },
      { enabled: !!chatId && chatId !== "new" },
    );

  // Memoize loaded messages to prevent unnecessary re-renders
  const loadedMessages = useMemo((): Message[] | null => {
    if (!chatData?.messages) return null;

    return chatData.messages.map((msg) => {
      // For all messages, use msgText field (schema has been updated)
      const content = msg.msgText ?? "";

      return {
        id: msg.id,
        content: content,
        role: msg.role as "user" | "assistant",
        timestamp: new Date(msg.createdAt),
      };
    });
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
      // Check if responseData is in new format (array with dataType, chartTitle, data)
      // or old format (object with keys as dataTypes)
      if (Array.isArray(lastAssistantData.responseData)) {
        // New format - extract data for backward compatibility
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
        // Old format - use as-is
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

      // Check if responseData is in new format (array) or old format (object)
      if (Array.isArray(lastAssistantData.responseData)) {
        // New format - use as-is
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
        // Old format - transform to new format
        transformedData = Object.entries(
          lastAssistantData.responseData as Record<
            string,
            Record<string, unknown>[]
          >,
        ).map(([dataType, data]) => ({
          dataType,
          chartTitle: "", // Old format doesn't have chartTitle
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

  const handleSend = async () => {
    if (!inputValue.trim() || isLoading || chatMutation.isPending) return;

    const userMessage: Message = {
      id: crypto.randomUUID(),
      content: inputValue,
      role: "user",
      timestamp: new Date(),
    };
    setMessages((prev: Message[]) => [...prev, userMessage]);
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

      // Handle chat ID redirect for new chats
      if (chatId === "new" && result.chatId) {
        router.replace(`/chat/${result.chatId}`);
      }

      // Set the data for the visualization components
      result.data.forEach((dataItem) => {
        setData(dataItem.dataType, dataItem.data);
      });

      // Add AI response to messages for chat display
      const aiMessage: Message = {
        id: crypto.randomUUID(),
        content: result.msgText,
        role: "assistant",
        timestamp: new Date(),
      };
      setMessages((prev: Message[]) => [...prev, aiMessage]);

      // Set the latest response for the right pane
      setLatestResponse({
        ...result,
        data: result.data,
      });
    } catch (error) {
      console.error("Chat error:", error);
      setLatestResponse(null);
    } finally {
      setIsLoading(false);
      setAiStatus("");
      // Clear loading state from localStorage
      localStorage.removeItem(`chat-loading-${chatId}`);
    }
  };

  const handleKeyPress = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void handleSend();
    }
  };

  const isWelcomeScreen =
    messages.length === 0 && !isLoading && !chatMutation.isPending;

  // Recommended prompts for new users
  const recommendedPrompts = [
    "Show me sales data for the last quarter",
    "Analyze customer demographics",
    "Create a chart of monthly revenue trends",
    "Find top performing products",
    "Generate a report on user engagement",
  ];

  const handlePromptClick = (prompt: string) => {
    setInputValue(prompt);
  };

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
              <h2 className="mb-2 text-3xl font-bold text-gray-900">
                Welcome to Crispy Chat
              </h2>
              <p className="text-lg text-gray-600">
                Ask questions about your data and get instant insights
              </p>
            </div>

            {!hasConnections ? (
              /* No connections - prompt user to connect data */
              <div className="w-full max-w-md text-center">
                <div className="rounded-xl border border-dashed border-gray-300 bg-white p-8 shadow-sm">
                  <Database className="mx-auto mb-4 h-12 w-12 text-gray-400" />
                  <h3 className="mb-2 text-lg font-semibold text-gray-800">
                    Connect a data source
                  </h3>
                  <p className="mb-6 text-sm text-gray-500">
                    To start analyzing your data, connect at least one data source first.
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
                {/* Centered Input Bar */}
                <div className="w-full max-w-2xl">
                  <div className="flex items-center gap-2 rounded-xl border bg-white p-2 shadow-sm">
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
                        !inputValue.trim() || isLoading || chatMutation.isPending
                      }
                      size="lg"
                    >
                      <Send className="h-4 w-4" />
                    </Button>
                  </div>
                </div>

                {/* Recommended Prompts */}
                <div className="w-full max-w-2xl">
                  <p className="mb-4 text-center text-sm text-gray-500">
                    Try these example questions:
                  </p>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {recommendedPrompts.map((prompt, index) => (
                      <button
                        key={index}
                        onClick={() => handlePromptClick(prompt)}
                        className="group rounded-xl border bg-white p-4 text-left shadow-sm transition-all duration-200 hover:border-gray-300 hover:shadow-md"
                      >
                        <p className="text-gray-700 group-hover:text-gray-900">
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
            // Check if this is the last assistant message to show analysis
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
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full font-semibold text-white ${
                    message.role === "user" ? "bg-blue-500" : "bg-gray-700"
                  }`}
                >
                  {message.role === "user" ? "U" : "AI"}
                </div>
                <div
                  className={`w-full max-w-xs rounded-lg px-4 py-3 shadow-sm lg:max-w-3xl ${
                    message.role === "user"
                      ? "bg-blue-500 text-white"
                      : "bg-white text-gray-900"
                  }`}
                >
                  <Streamdown>{message.content}</Streamdown>
                  {/* Show analysis content inside AI bubble on mobile/tablet only */}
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
            <div className="flex items-start gap-3">
              <div className="flex h-8 w-8 items-center justify-center rounded-full bg-gray-700 font-semibold text-white">
                AI
              </div>
              <div className="w-full max-w-xs rounded-lg bg-white px-4 py-3 text-gray-900 shadow-sm lg:max-w-3xl">
                <div className="flex items-center gap-2">
                  <div className="h-4 w-4 animate-spin rounded-full border-2 border-solid border-gray-400 border-r-transparent"></div>
                  <span className="text-sm text-gray-600">
                    {aiStatus || "Thinking..."}
                  </span>
                </div>
              </div>
            </div>
          )}
      </div>
      {!isWelcomeScreen && (
        <div className="border-t bg-white p-4">
          {!hasConnections && (
            <p className="mb-2 text-center text-xs text-amber-600">
              No data sources connected.{" "}
              <Link href="/connections" className="underline hover:text-amber-700">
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
              placeholder={hasConnections ? "Ask a question..." : "Connect a data source first..."}
              className="flex-1 rounded-xl"
              disabled={isLoading || chatMutation.isPending || !hasConnections}
            />
            <Button
              onClick={handleSend}
              disabled={
                !inputValue.trim() || isLoading || chatMutation.isPending || !hasConnections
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

// Context to share state between ChatView and AnalysisPane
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

function useChat() {
  const context = useContext(ChatContext);
  if (!context) throw new Error("useChat must be used within a ChatProvider");
  return context;
}

function ChatProvider({ children }: { children: ReactNode }) {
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
        // Expire loading state after 5 minutes to prevent stale states
        if (storedLoading && now - timestamp < 5 * 60 * 1000) {
          setIsLoading(true);
        } else {
          // Clear expired loading state
          localStorage.removeItem(`chat-loading-${chatId}`);
        }
      } catch {
        // Clear corrupted data
        localStorage.removeItem(`chat-loading-${chatId}`);
      }
    }
  }, [chatId]);

  // Update localStorage when loading state changes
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

// Main component that sets up the layout and providers
export default function ChatPage() {
  const [isResizing, setIsResizing] = useState(false);
  const [paneWidth, setPaneWidth] = useState(50);
  const [isDesktop, setIsDesktop] = useState(false);
  const mainContentRef = useRef<HTMLDivElement>(null);

  // Detect screen size
  useEffect(() => {
    const checkDesktop = () => {
      setIsDesktop(window.innerWidth >= 1024);
    };

    checkDesktop();
    window.addEventListener("resize", checkDesktop);

    return () => window.removeEventListener("resize", checkDesktop);
  }, []);

  const handleMouseDown = (e: React.MouseEvent) => {
    e.preventDefault();
    setIsResizing(true);
  };

  const handleMouseUp = () => {
    setIsResizing(false);
  };

  const handleMouseMove = useCallback(
    (e: MouseEvent) => {
      if (isResizing && mainContentRef.current) {
        const rect = mainContentRef.current.getBoundingClientRect();
        const newWidth = ((e.clientX - rect.left) / rect.width) * 100;
        if (newWidth > 25 && newWidth < 75) {
          setPaneWidth(newWidth);
        }
      }
    },
    [isResizing],
  );

  useEffect(() => {
    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
    };
  }, [handleMouseMove]);

  return (
    <DataProvider>
      <ChatProvider>
        <div className="flex h-screen flex-col bg-gray-50">
          <header className="flex h-16 shrink-0 items-center gap-2 border-b px-4">
            <SidebarTrigger className="-ml-1" />
            <Separator
              orientation="vertical"
              className="mr-2 data-[orientation=vertical]:h-4"
            />
            <h1 className="text-xl font-bold text-gray-900">Crispy Chat</h1>
          </header>
          <div className="flex flex-1 overflow-hidden" ref={mainContentRef}>
            {/* Left Pane - Chat (Full width on mobile, split on desktop) */}
            <div
              className="flex w-full flex-col lg:border-r"
              style={{
                flexBasis: isDesktop ? `${paneWidth}%` : "100%",
              }}
            >
              <ChatView />
            </div>

            {/* Resizer - Hidden on mobile/tablet */}
            <div
              className="hidden w-2 cursor-col-resize bg-gray-200 hover:bg-gray-300 lg:block"
              onMouseDown={handleMouseDown}
            />

            {/* Right Pane - Hidden on mobile/tablet */}
            <div className="hidden flex-1 overflow-y-auto p-4 lg:block">
              <AnalysisPane />
            </div>
          </div>
        </div>
      </ChatProvider>
    </DataProvider>
  );
}
