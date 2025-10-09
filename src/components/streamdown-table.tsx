"use client";

import { useMemo } from "react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "~/components/ui/table";
import { useData } from "~/lib/data-context";

interface StreamdownTableProps {
  dataKey?: string;
  data?: Record<string, unknown>[];
  title?: string;
}

function getDataFromContext(
  dataFromContext: Record<string, Record<string, unknown>[]>,
  dataKey: string,
): Record<string, unknown>[] {
  if (
    dataFromContext &&
    typeof dataFromContext === "object" &&
    dataKey in dataFromContext
  ) {
    const data = dataFromContext[dataKey];
    if (Array.isArray(data)) {
      return data;
    }
  }
  return [];
}

export function StreamdownTable({
  dataKey,
  data,
  title,
}: StreamdownTableProps) {
  const { data: dataFromContext } = useData();

  const attributeBasedTable = useMemo(() => {
    const rawData = data ?? getDataFromContext(dataFromContext, dataKey ?? "");
    if (!rawData || !Array.isArray(rawData) || rawData.length === 0) {
      return null;
    }

    const columns = Object.keys(rawData[0] ?? {}).map((key) => ({
      name: key,
      displayName: key
        .replace(/_/g, " ")
        .replace(/\b\w/g, (l) => l.toUpperCase())
        .replace(/Count$/, "Count")
        .replace(/Time$/, "Time"),
    }));

    const rows = rawData.map((row) =>
      columns.map((col) => {
        const value = row[col.name];

        if (value === null || value === undefined) return "";

        // Handle nested objects (like created_time.value)
        if (typeof value === "object" && value !== null) {
          if ("value" in value) {
            const nestedValue = (value as Record<string, unknown>).value;
            // If it's a date string, format it nicely
            if (typeof nestedValue === "string" && nestedValue.includes("T")) {
              try {
                return new Date(nestedValue).toLocaleDateString();
              } catch {
                return String(nestedValue);
              }
            }
            return String(nestedValue);
          }
          return JSON.stringify(value);
        }

        // Handle numbers - format them nicely
        if (typeof value === "number") {
          // If it's a small decimal (like engagement rate), show as percentage
          if (value > 0 && value < 1) {
            return `${(value * 100).toFixed(2)}%`;
          }
          // Otherwise, show as regular number
          return value.toString();
        }

        // Handle strings
        if (typeof value === "string") {
          return value;
        }

        // Handle boolean
        if (typeof value === "boolean") {
          return value ? "Yes" : "No";
        }

        // This should never be reached due to the checks above
        return "";
      }),
    );

    return {
      title,
      columns,
      rows,
    };
  }, [dataKey, data, title, dataFromContext]);

  if (!attributeBasedTable) {
    return (
      <div className="my-4 rounded-lg border border-dashed border-red-200 bg-red-50 p-4 text-sm text-red-700">
        Unable to render table. The provided data format is invalid or missing.
      </div>
    );
  }

  const { columns, rows, title: tableTitle } = attributeBasedTable;
  const hasRows = rows.length > 0;

  return (
    <div className="my-4 overflow-hidden rounded-lg border bg-white">
      {tableTitle && (
        <h4 className="border-b bg-gray-50 p-4 font-medium text-gray-900">
          {tableTitle}
        </h4>
      )}
      <div className="overflow-x-auto p-4">
        <Table>
          <TableHeader>
            <TableRow>
              {columns.map((column, index) => (
                <TableHead key={index}>{column.displayName}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {hasRows ? (
              rows.map((row, rowIndex) => (
                <TableRow key={rowIndex}>
                  {row.map((cell, cellIndex) => (
                    <TableCell key={cellIndex}>
                      {cell.length > 15 ? `${cell.substring(0, 15)}...` : cell}
                    </TableCell>
                  ))}
                </TableRow>
              ))
            ) : (
              <TableRow>
                <TableCell
                  className="text-muted-foreground"
                  colSpan={columns.length}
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
