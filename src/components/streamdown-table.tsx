"use client";

import type { ReactNode } from "react";
import { Children, useMemo } from "react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "~/components/ui/table";

interface LegacyTableContent {
  title?: string;
  headers?: string[];
  rows?: (string | number)[][];
}

interface TableContent {
  title?: string;
  columns?: Array<{ name: string }>;
  rows?: (string | number)[][];
}

interface StreamdownTableProps {
  children?: ReactNode;
}

function extractJsonFromChildren<T>(children?: ReactNode): T | null {
  if (!children) return null;
  const text = Children.toArray(children)
    .map((child) => {
      if (typeof child === "string" || typeof child === "number") {
        return String(child);
      }
      return "";
    })
    .join("")
    .trim();

  if (!text) {
    return null;
  }

  try {
    return JSON.parse(text) as T;
  } catch (error) {
    console.error("Failed to parse table JSON", error, text);
    return null;
  }
}

interface NormalisedTableContent {
  title?: string;
  columns: Array<{ name: string }>;
  rows: (string | number)[][];
}

function normaliseTableContent(
  content: TableContent | LegacyTableContent | null,
): NormalisedTableContent | null {
  if (!content) return null;

  let columns: Array<{ name: string }> | undefined;
  if ("columns" in content && Array.isArray(content.columns)) {
    columns = content.columns;
  } else if ("headers" in content && Array.isArray(content.headers)) {
    columns = content.headers.map((header) => ({ name: header }));
  }

  if (!columns || columns.length === 0) {
    return null;
  }

  const rows = Array.isArray(content.rows) ? content.rows : [];

  return {
    title: content.title,
    columns,
    rows,
  };
}

export function StreamdownTable({ children }: StreamdownTableProps) {
  const parsed = useMemo(
    () => extractJsonFromChildren<TableContent | LegacyTableContent>(children),
    [children],
  );
  const table = useMemo(() => normaliseTableContent(parsed), [parsed]);

  if (!table) {
    return (
      <div className="my-4 rounded-lg border border-dashed border-red-200 bg-red-50 p-4 text-sm text-red-700">
        Unable to render table. The provided data format is invalid.
      </div>
    );
  }

  const hasRows = table.rows.length > 0;

  return (
    <div className="my-4 overflow-hidden rounded-lg border bg-white">
      {table.title && (
        <h4 className="border-b bg-gray-50 p-4 font-medium text-gray-900">
          {table.title}
        </h4>
      )}
      <div className="overflow-x-auto p-4">
        <Table>
          <TableHeader>
            <TableRow>
              {table.columns.map((column, index) => (
                <TableHead key={index}>{column.name}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {hasRows ? (
              table.rows.map((row, rowIndex) => (
                <TableRow key={rowIndex}>
                  {row.map((cell, cellIndex) => (
                    <TableCell key={cellIndex}>{cell}</TableCell>
                  ))}
                </TableRow>
              ))
            ) : (
              <TableRow>
                <TableCell
                  className="text-muted-foreground"
                  colSpan={table.columns.length}
                >
                  No data available.
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
