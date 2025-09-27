"use client";

import {
  AlertTriangle,
  BarChart3,
  DollarSign,
  Eye,
  EyeOff,
  Target,
  TrendingUp,
  Zap,
} from "lucide-react";
import { useState } from "react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Separator } from "~/components/ui/separator";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "~/components/ui/table";
import { api } from "~/trpc/react";

interface Message {
  id: string;
  content: string | React.ReactNode;
  role: "user" | "assistant";
  timestamp: Date;
}

interface ChatResponse {
  query: string;
  data: Record<string, unknown>[];
  insights: string;
  schema: string;
  source: string;
  dataVolume: number;
  availableSources: Array<{
    source: string;
    tableCount: number;
    hasData: boolean;
  }>;
  totalSources: number;
  sourceResults: Array<{
    source: string;
    rowCount: number;
    hasError: boolean;
    error?: string;
  }>;
  failedSources: string[];
}

// Phase 4.1: Insight-Focused Display Component
function InsightDisplay({ response }: { response: ChatResponse }) {
  const [showRawData, setShowRawData] = useState(false);

  // Determine insight type and icon based on content
  const getInsightType = (insights: string) => {
    const lowerInsights = insights.toLowerCase();
    if (
      lowerInsights.includes("performance") ||
      lowerInsights.includes("campaign")
    ) {
      return {
        type: "Performance Analysis",
        icon: Target,
        color: "text-blue-600",
      };
    }
    if (
      lowerInsights.includes("budget") ||
      lowerInsights.includes("roi") ||
      lowerInsights.includes("cost")
    ) {
      return {
        type: "Financial Analysis",
        icon: DollarSign,
        color: "text-green-600",
      };
    }
    if (
      lowerInsights.includes("trend") ||
      lowerInsights.includes("growth") ||
      lowerInsights.includes("change")
    ) {
      return {
        type: "Trend Analysis",
        icon: TrendingUp,
        color: "text-purple-600",
      };
    }
    if (
      lowerInsights.includes("anomaly") ||
      lowerInsights.includes("unusual") ||
      lowerInsights.includes("spike")
    ) {
      return {
        type: "Anomaly Detection",
        icon: AlertTriangle,
        color: "text-orange-600",
      };
    }
    return {
      type: "Business Intelligence",
      icon: BarChart3,
      color: "text-indigo-600",
    };
  };

  const insightMeta = getInsightType(response.insights);
  const IconComponent = insightMeta.icon;

  return (
    <div className="space-y-4">
      {/* Primary Insights Display */}
      <div className="rounded-lg border bg-gradient-to-r from-blue-50 to-indigo-50 p-6">
        <div className="mb-4 flex items-center gap-3">
          <div className={`rounded-full bg-white p-2 shadow-sm`}>
            <IconComponent className={`h-6 w-6 ${insightMeta.color}`} />
          </div>
          <div>
            <h3 className="text-lg font-semibold text-gray-900">
              {insightMeta.type}
            </h3>
            <div className="flex items-center gap-4 text-sm text-gray-600">
              <span className="flex items-center gap-1">
                <Zap className="h-4 w-4" />
                AI-Generated Insights
              </span>
              <span>•</span>
              <span>{response.dataVolume} data points analyzed</span>
              <span>•</span>
              <span>{response.totalSources} sources queried</span>
            </div>
          </div>
        </div>

        <div className="prose prose-sm max-w-none">
          <div className="leading-relaxed whitespace-pre-wrap text-gray-800">
            {response.insights}
          </div>
        </div>

        {/* Confidence indicator */}
        <div className="mt-4 flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs text-gray-500">
            <div className="flex items-center gap-1">
              <div className="h-2 w-2 rounded-full bg-green-500"></div>
              <span>High Confidence Analysis</span>
            </div>
          </div>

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
      </div>

      {/* Raw Data Toggle Section */}
      {showRawData && (
        <div className="space-y-4">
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
                    <div className="text-sm font-medium">{source.source}</div>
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
            {response.failedSources.length > 0 && (
              <div className="mt-3 text-sm text-red-600">
                Failed sources: {response.failedSources.join(", ")}
              </div>
            )}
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
            <div className="mt-3 space-y-3">
              <div>
                <h5 className="mb-1 text-sm font-medium text-gray-700">
                  Executed Query
                </h5>
                <pre className="overflow-x-auto rounded border bg-white p-3 text-xs">
                  {response.query}
                </pre>
              </div>
              <div className="grid grid-cols-2 gap-4 text-sm">
                <div>
                  <span className="font-medium text-gray-700">Schema:</span>{" "}
                  {response.schema}
                </div>
                <div>
                  <span className="font-medium text-gray-700">
                    Primary Source:
                  </span>{" "}
                  {response.source}
                </div>
              </div>
            </div>
          </details>
        </div>
      )}
    </div>
  );
}

function DataTable({ data }: { data: Record<string, unknown>[] }) {
  if (!data || data.length === 0) {
    return <p>No data available</p>;
  }

  const firstRow = data[0];
  if (!firstRow) {
    return <p>No data available</p>;
  }

  const columns = Object.keys(firstRow);

  return (
    <div className="my-4 overflow-x-auto">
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
              {columns.map((column) => {
                const value = row[column];
                let displayValue = "";

                if (value === null || value === undefined) {
                  displayValue = "";
                } else if (typeof value === "object") {
                  displayValue = JSON.stringify(value);
                } else if (
                  typeof value === "string" ||
                  typeof value === "number" ||
                  typeof value === "boolean"
                ) {
                  displayValue = String(value);
                } else {
                  displayValue = "[Complex Value]";
                }

                return <TableCell key={column}>{displayValue}</TableCell>;
              })}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

export default function Chat() {
  const [messages, setMessages] = useState<Message[]>([]);
  const [inputValue, setInputValue] = useState("");
  const askMutation = api.chat.ask.useMutation();

  const handleSend = () => {
    if (!inputValue.trim()) return;

    const userMessage: Message = {
      id: crypto.randomUUID(),
      content: inputValue,
      role: "user",
      timestamp: new Date(),
    };

    setMessages((prev) => [...prev, userMessage]);
    const messageToSend = inputValue;
    setInputValue("");

    // Call the chat.ask API
    askMutation.mutate(
      { message: messageToSend },
      {
        onSuccess: (data) => {
          const assistantMessage: Message = {
            id: crypto.randomUUID(),
            content: (
              <div>
                <InsightDisplay response={data} />
              </div>
            ),
            role: "assistant",
            timestamp: new Date(),
          };
          setMessages((prev) => [...prev, assistantMessage]);
        },
        onError: (error) => {
          const errorMessage: Message = {
            id: crypto.randomUUID(),
            content: `Error: ${error.message}`,
            role: "assistant",
            timestamp: new Date(),
          };
          setMessages((prev) => [...prev, errorMessage]);
        },
      },
    );
  };

  const handleKeyPress = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  return (
    <div className="flex h-screen flex-col">
      {/* Header */}
      <div className="border-b p-4">
        <h1 className="text-2xl font-bold">Data Chat</h1>
        <p className="text-sm text-gray-600">Ask questions about your data</p>
      </div>

      {/* Messages Area */}
      <div className="flex-1 space-y-4 overflow-y-auto p-4">
        {messages.length === 0 ? (
          <div className="flex h-full items-center justify-center text-center">
            <div>
              <h2 className="mb-2 text-xl font-semibold">
                Welcome to Data Chat
              </h2>
              <p className="text-gray-600">
                Connect your data sources and start asking questions about your
                data.
              </p>
            </div>
          </div>
        ) : (
          messages.map((message) => (
            <div
              key={message.id}
              className={`flex ${
                message.role === "user" ? "justify-end" : "justify-start"
              }`}
            >
              <div
                className={`max-w-xs rounded-lg px-4 py-2 lg:max-w-md ${
                  message.role === "user"
                    ? "bg-blue-500 text-white"
                    : "bg-gray-200 text-gray-800"
                }`}
              >
                {typeof message.content === "string" ? (
                  <p>{message.content}</p>
                ) : (
                  message.content
                )}
                <p className="mt-1 text-xs opacity-70">
                  {message.timestamp.toLocaleTimeString()}
                </p>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Input Area */}
      <div className="border-t p-4">
        <div className="flex gap-2">
          <Input
            value={inputValue}
            onChange={(e) => setInputValue(e.target.value)}
            onKeyPress={handleKeyPress}
            placeholder="Ask a question about your data..."
            className="flex-1"
            disabled={askMutation.isPending}
          />
          <Button
            onClick={handleSend}
            disabled={!inputValue.trim() || askMutation.isPending}
          >
            {askMutation.isPending ? "Sending..." : "Send"}
          </Button>
        </div>
      </div>
    </div>
  );
}
