"use client";

import { Eye, EyeOff } from "lucide-react";
import { useParams, useRouter } from "next/navigation";
import type { ComponentType, KeyboardEvent, ReactNode } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Streamdown } from "streamdown";
import { StreamdownChart } from "~/components/streamdown-chart";
import { StreamdownTable } from "~/components/streamdown-table";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Separator } from "~/components/ui/separator";
import { Skeleton } from "~/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "~/components/ui/table";
import { api } from "~/trpc/react";

type ChatResponse = {
  chatId?: string;
  streamdown: string;
  data: Record<string, unknown>[];
  query: string;
  sourceResults: Array<{
    source: string;
    rowCount: number;
    hasError: boolean;
    error?: string;
    serviceName?: string;
  }>;
};

interface Message {
  id: string;
  content: string | ReactNode;
  role: "user" | "assistant";
  timestamp: Date;
}

const streamdownComponents: Record<string, ComponentType> = {
  "sd-chart": StreamdownChart,
  "sd-table": StreamdownTable,
};

function AssistantResponse({ response }: { response: ChatResponse }) {
  const [showRawData, setShowRawData] = useState(false);

  return (
    <div className="space-y-4">
      {/* [MODIFIED] Pass the custom components to Streamdown */}
      <div className="prose prose-sm max-w-none text-gray-800">
        <Streamdown components={streamdownComponents as never}>
          {response.streamdown}
        </Streamdown>
      </div>

      {/* Toggle Button for Raw Data */}
      <div className="mt-4 flex items-center justify-end">
        <Button
          variant="outline"
          size="sm"
          onClick={() => setShowRawData(!showRawData)}
          className="flex items-center gap-2"
        >
          {showRawData ? (
            <EyeOff className="h-4 w-4" />
          ) : (
            <Eye className="h-4 w-4" />
          )}
          {showRawData ? "Hide Raw Data" : "Show Raw Data"}
        </Button>
      </div>

      {/* Raw Data Toggle Section */}
      {showRawData && (
        <div className="space-y-4 pt-4">
          <Separator />
          {/* Source Summary */}
          <div className="rounded-lg border bg-gray-50 p-4">
            <h4 className="mb-3 font-medium text-gray-900">
              Data Sources Summary
            </h4>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
              {response.sourceResults.map((source) => (
                <div
                  key={source.source}
                  className="flex items-center justify-between rounded border bg-white p-3"
                >
                  <div>
                    <div className="text-sm font-medium">
                      {source.serviceName ?? source.source}
                    </div>
                    <div className="text-xs text-gray-500">
                      {source.hasError ? "Failed" : `${source.rowCount} rows`}
                    </div>
                  </div>
                  <div
                    className={`h-3 w-3 rounded-full ${source.hasError ? "bg-red-500" : "bg-green-500"}`}
                  ></div>
                </div>
              ))}
            </div>
          </div>
          {/* Raw Data Table */}
          <div className="rounded-lg border bg-white p-4">
            <h4 className="mb-3 font-medium text-gray-900">
              Raw Data ({response.data.length} rows)
            </h4>
            <DataTable data={response.data} />
          </div>
          {/* Query Details */}
          <details className="rounded-lg border bg-gray-50 p-4">
            <summary className="cursor-pointer font-medium text-gray-900">
              Technical Details
            </summary>
            <div className="mt-3">
              <h5 className="mb-1 text-sm font-medium text-gray-700">
                Executed SQL Queries
              </h5>
              <pre className="overflow-x-auto rounded border bg-white p-3 text-xs">
                {response.query}
              </pre>
            </div>
          </details>
        </div>
      )}
    </div>
  );
}

function DataTable({ data }: { data: Record<string, unknown>[] }) {
  if (!data || data.length === 0) {
    return <p className="text-sm text-gray-500">No data available</p>;
  }

  const columnOrder = new Set<string>();
  for (const row of data) {
    if (!row) continue;
    for (const key of Object.keys(row)) {
      columnOrder.add(key);
    }
  }

  const columns = Array.from(columnOrder);
  const sourceIndex = columns.indexOf("_source");
  if (sourceIndex > 0) {
    columns.splice(sourceIndex, 1);
    columns.unshift("_source");
  }
  const formatValue = (value: unknown): string => {
    if (value === null || value === undefined) return "";

    if (value instanceof Date) {
      return value.toISOString();
    }

    if (Array.isArray(value)) {
      return value.map((item) => formatValue(item)).join(", ");
    }

    if (typeof value === "object") {
      try {
        return JSON.stringify(value);
      } catch (error) {
        console.error("Failed to stringify table value", error, value);
        return "";
      }
    }

    if (typeof value === "string") {
      return value;
    }

    if (typeof value === "number") {
      return Number.isFinite(value) ? value.toLocaleString() : `${value}`;
    }

    if (typeof value === "boolean") {
      return value ? "true" : "false";
    }

    if (typeof value === "bigint") {
      return value.toString();
    }

    if (typeof value === "symbol") {
      return value.toString();
    }

    if (typeof value === "function") {
      return "[function]";
    }

    return "";
  };

  return (
    <div className="max-h-96 overflow-auto">
      <Table>
        <TableHeader>
          <TableRow>
            {columns.map((column) => (
              <TableHead key={column} className="capitalize">
                {column.replace(/_/g, " ")}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {data.map((row, index) => (
            <TableRow key={index}>
              {columns.map((column) => (
                <TableCell key={column}>{formatValue(row[column])}</TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

export default function Chat() {
  const params = useParams<{ chatId: string }>();
  const router = useRouter();
  const chatId = params.chatId;

  const [messages, setMessages] = useState<Message[]>([]);
  const [inputValue, setInputValue] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [latestResponse, setLatestResponse] = useState<ChatResponse | null>(
    null,
  );
  const [progress, setProgress] = useState<{
    stage: string;
    message: string;
    progress: number;
  } | null>(null);

  const [isResizing, setIsResizing] = useState(false);
  const [paneWidth, setPaneWidth] = useState(50);
  const mainContentRef = useRef<HTMLDivElement>(null);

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

  // Load chat history using tRPC
  const { data: chatData, isLoading: isLoadingHistory } =
    api.chatHistory.getChat.useQuery(
      { chatId },
      { enabled: !!chatId && chatId !== "new" },
    );

  // Update messages when chat data is loaded
  useEffect(() => {
    if (chatData?.messages) {
      const loadedMessages: Message[] = [];
      let lastAssistantResponse: ChatResponse | null = null;

      for (const msg of chatData.messages) {
        if (msg.role === "user") {
          loadedMessages.push({
            id: msg.id,
            content: msg.content,
            role: "user",
            timestamp: new Date(msg.createdAt),
          });
        } else if (msg.role === "assistant" && msg.streamdown) {
          loadedMessages.push({
            id: msg.id,
            content: "I can help you with that.",
            role: "assistant",
            timestamp: new Date(msg.createdAt),
          });
          lastAssistantResponse = {
            streamdown: msg.streamdown,
            data: (msg.data as Record<string, unknown>[]) ?? [],
            query: msg.query ?? "",
            sourceResults:
              (msg.sourceResults as Array<{
                source: string;
                rowCount: number;
                hasError: boolean;
                error?: string;
                serviceName?: string;
              }>) ?? [],
          };
        }
      }

      setMessages(loadedMessages);
      if (lastAssistantResponse) {
        setLatestResponse(lastAssistantResponse);
      }
    }
  }, [chatData]);

  const handleSend = async () => {
    if (!inputValue.trim() || isLoading) return;

    const userMessage: Message = {
      id: crypto.randomUUID(),
      content: inputValue,
      role: "user",
      timestamp: new Date(),
    };
    setMessages((prev) => [...prev, userMessage]);
    const messageToSend = inputValue;
    setInputValue("");
    setIsLoading(true);
    setLatestResponse(null); // Clear previous response
    setProgress({
      stage: "initialization",
      message: "Starting...",
      progress: 0,
    });

    // Add a placeholder AI message
    const aiPlaceholder: Message = {
      id: crypto.randomUUID(),
      content: "I can help you with that.",
      role: "assistant",
      timestamp: new Date(),
    };
    setMessages((prev) => [...prev, aiPlaceholder]);

    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          message: messageToSend,
          chatId: chatId === "new" ? undefined : chatId,
        }),
      });

      if (!response.ok) {
        throw new Error("Failed to get response");
      }

      const reader = response.body?.getReader();
      const decoder = new TextDecoder();

      if (!reader) throw new Error("No reader available");

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        const chunk = decoder.decode(value);
        const lines = chunk.split("\n\n");

        for (const line of lines) {
          if (line.startsWith("data: ")) {
            const data = JSON.parse(line.slice(6)) as {
              type: string;
              stage?: string;
              message?: string;
              progress?: number;
              data?: ChatResponse;
              error?: string;
            };

            if (data.type === "progress") {
              setProgress({
                stage: data.stage!,
                message: data.message!,
                progress: data.progress!,
              });
            } else if (data.type === "result") {
              setLatestResponse(data.data!);
              setProgress(null);

              // If this was a new chat and we got a chatId back, redirect
              if (chatId === "new" && data.data?.chatId) {
                router.push(`/chat/${data.data.chatId}`);
              }
            } else if (data.type === "error") {
              throw new Error(data.error);
            }
          }
        }
      }
    } catch (error) {
      const errorMessage: Message = {
        id: crypto.randomUUID(),
        content: `An error occurred: ${error instanceof Error ? error.message : "Unknown error"}`,
        role: "assistant",
        timestamp: new Date(),
      };
      setMessages((prev) => [...prev, errorMessage]);
      setProgress(null);
    } finally {
      setIsLoading(false);
    }
  };

  const handleKeyPress = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void handleSend();
    }
  };

  const isWelcomeScreen = messages.length === 0 && !isLoading;

  return (
    <div className="flex h-screen flex-col bg-gray-50" ref={mainContentRef}>
      <header className="border-b bg-white p-4">
        <h1 className="text-xl font-bold text-gray-900">Data Chat</h1>
      </header>
      <div className="flex flex-1 overflow-hidden">
        {/* Left Pane */}
        <div
          className="flex flex-col border-r"
          style={{ flexBasis: `${paneWidth}%` }}
        >
          <main className="flex-1 space-y-6 overflow-y-auto p-4">
            {isLoadingHistory ? (
              <div className="flex h-full items-center justify-center">
                <div className="text-center">
                  <div className="mb-4 inline-block h-8 w-8 animate-spin rounded-full border-4 border-solid border-gray-800 border-r-transparent"></div>
                  <p className="text-gray-600">Loading chat history...</p>
                </div>
              </div>
            ) : isWelcomeScreen ? (
              <div className="flex h-full items-center justify-center text-center">
                <div>
                  <h2 className="text-xl font-semibold text-gray-800">
                    Welcome
                  </h2>
                  <p className="text-gray-600">
                    Ask a question about your connected data sources to begin.
                  </p>
                </div>
              </div>
            ) : (
              messages.map((message) => (
                <div
                  key={message.id}
                  className={`flex items-start gap-3 ${
                    message.role === "user" ? "flex-row-reverse" : ""
                  }`}
                >
                  <div
                    className={`flex h-8 w-8 items-center justify-center rounded-full font-semibold text-white ${
                      message.role === "user" ? "bg-blue-500" : "bg-gray-700"
                    }`}
                  >
                    {message.role === "user" ? "U" : "AI"}
                  </div>
                  <div
                    className={`w-full max-w-xs rounded-lg px-4 py-3 shadow-sm lg:max-w-3xl ${
                      message.role === "user"
                        ? "rounded-br-none bg-blue-500 text-white"
                        : "rounded-bl-none border bg-white text-gray-900"
                    }`}
                  >
                    {message.content}
                  </div>
                </div>
              ))
            )}
          </main>
          <footer className="border-t bg-white p-4">
            <div className="flex items-center gap-2">
              <Input
                value={inputValue}
                onChange={(e) => setInputValue(e.target.value)}
                onKeyDown={handleKeyPress}
                placeholder="e.g., How did my campaigns perform last week?"
                className="flex-1"
                disabled={isLoading}
              />
              <Button
                onClick={handleSend}
                disabled={!inputValue.trim() || isLoading}
              >
                Send
              </Button>
            </div>
          </footer>
        </div>

        {/* Resizer */}
        <div
          className="w-2 cursor-col-resize bg-gray-200 hover:bg-gray-300"
          onMouseDown={handleMouseDown}
        />

        {/* Right Pane */}
        <div className="flex-1 overflow-y-auto p-4">
          {isLoading && !latestResponse && (
            <div className="space-y-4">
              {progress && (
                <div className="rounded-lg border bg-white p-4 shadow-sm">
                  <p className="text-sm font-medium text-gray-700">
                    {progress.message}
                  </p>
                  <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-gray-200">
                    <div
                      className="h-full bg-blue-500 transition-all duration-300"
                      style={{ width: `${progress.progress}%` }}
                    />
                  </div>
                  <p className="mt-1 text-xs text-gray-500 capitalize">
                    {progress.stage.replace(/-/g, " ")}
                  </p>
                </div>
              )}
              <Skeleton className="h-[400px] w-full" />
              <div className="space-y-2">
                <Skeleton className="h-4 w-3/4" />
                <Skeleton className="h-4 w-1/2" />
              </div>
            </div>
          )}
          {latestResponse && <AssistantResponse response={latestResponse} />}
          {!isLoading && !latestResponse && messages.length > 0 && (
            <div className="flex h-full items-center justify-center text-center">
              <div>
                <h2 className="text-xl font-semibold text-gray-800">
                  Analysis & Insights
                </h2>
                <p className="text-gray-600">
                  Your generated charts, tables, and insights will appear here.
                </p>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
