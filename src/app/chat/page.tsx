"use client";

import { Eye, EyeOff } from "lucide-react";
import type { ComponentType, KeyboardEvent, ReactNode } from "react";
import { useState } from "react";
import { Streamdown } from "streamdown";
import { StreamdownChart } from "~/components/streamdown-chart"; // [NEW] Import chart renderer
import { StreamdownTable } from "~/components/streamdown-table"; // [NEW] Import table renderer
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
import type { RouterOutputs } from "~/trpc/react";
import { api } from "~/trpc/react";

type ChatResponse = RouterOutputs["chat"]["ask"];

interface Message {
  id: string;
  content: string | ReactNode;
  role: "user" | "assistant";
  timestamp: Date;
}

// [NEW] Define the components to be used by Streamdown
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
    askMutation.mutate(
      { message: messageToSend },
      {
        onSuccess: (data) => {
          const assistantMessage: Message = {
            id: crypto.randomUUID(),
            content: <AssistantResponse response={data} />,
            role: "assistant",
            timestamp: new Date(),
          };
          setMessages((prev) => [...prev, assistantMessage]);
        },
        onError: (error) => {
          const errorMessage: Message = {
            id: crypto.randomUUID(),
            content: `An error occurred: ${error.message}`,
            role: "assistant",
            timestamp: new Date(),
          };
          setMessages((prev) => [...prev, errorMessage]);
        },
      },
    );
  };

  const handleKeyPress = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  return (
    <div className="flex h-screen flex-col bg-gray-50">
      <header className="border-b bg-white p-4">
        <h1 className="text-xl font-bold text-gray-900">Data Chat</h1>
      </header>
      <main className="flex-1 space-y-6 overflow-y-auto p-4">
        {messages.length === 0 ? (
          <div className="flex h-full items-center justify-center text-center">
            <div>
              <h2 className="text-xl font-semibold text-gray-800">Welcome</h2>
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
        {askMutation.isPending && (
          <div className="flex items-start gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-gray-700 font-semibold text-white">
              AI
            </div>
            <div className="rounded-lg border bg-white px-4 py-3 shadow-sm">
              <div className="flex items-center gap-2 text-gray-500">
                <div className="h-2 w-2 animate-pulse rounded-full bg-gray-400 delay-75"></div>
                <div className="h-2 w-2 animate-pulse rounded-full bg-gray-400 delay-150"></div>
                <div className="h-2 w-2 animate-pulse rounded-full bg-gray-400 delay-300"></div>
              </div>
            </div>
          </div>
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
            disabled={askMutation.isPending}
          />
          <Button
            onClick={handleSend}
            disabled={!inputValue.trim() || askMutation.isPending}
          >
            Send
          </Button>
        </div>
      </footer>
    </div>
  );
}
