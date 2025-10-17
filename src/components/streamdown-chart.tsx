"use client";

import type { ReactElement } from "react";
import { useMemo } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  type ChartConfig,
  ChartContainer,
  ChartTooltipContent,
} from "~/components/ui/chart";
import { useData } from "~/lib/data-context";

type ChartType = "bar" | "line" | "pie" | "doughnut";

interface StreamdownChartProps {
  dataKey?: string;
  data?: Record<string, unknown>[];
  type?: ChartType;
  title?: string;
  "x-axis-field"?: string;
  "y-axis-fields"?: string;
  "x-axis-title"?: string;
  "y-axis-title"?: string;
}

const COLORS = [
  "#3b82f6",
  "#ef4444",
  "#10b981",
  "#f59e0b",
  "#8b5cf6",
  "#ec4899",
  "#6366f1",
  "#14b8a6",
];

// Helper function to trim long strings for chart labels
function trimLabel(value: string, maxLength = 15): string {
  if (!value || typeof value !== "string") return value;
  if (value.length <= maxLength) return value;
  return value.substring(0, maxLength) + "...";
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

export function StreamdownChart({
  dataKey,
  data,
  type,
  title,
  "x-axis-field": xAxisField,
  "y-axis-fields": yAxisFields,
  "x-axis-title": xAxisTitle,
  "y-axis-title": yAxisTitle,
}: StreamdownChartProps) {
  const { data: dataFromContext } = useData();

  const {
    chartData,
    chartConfig,
    yAxisFields: fields,
  } = useMemo(() => {
    if (!type) {
      return { chartData: [], chartConfig: {}, yAxisFields: [] };
    }

    const rawData = data ?? getDataFromContext(dataFromContext, dataKey ?? "");

    if (!rawData || !Array.isArray(rawData) || rawData.length === 0) {
      return { chartData: [], chartConfig: {}, yAxisFields: [] };
    }

    const yFields = yAxisFields
      ? yAxisFields.split(",").map((f) => f.trim())
      : Object.keys(rawData[0] ?? {}).filter(
          (key) => key !== xAxisField && typeof rawData[0]?.[key] === "number",
        );

    const newChartData = rawData.map((row) => {
      const entry: Record<string, string | number> = {};

      if (xAxisField && row[xAxisField]) {
        const xValue = row[xAxisField];
        // Handle nested date objects like {"value": "2025-10-06"}
        if (
          typeof xValue === "object" &&
          xValue !== null &&
          "value" in xValue
        ) {
          entry.name = trimLabel(String(xValue.value));
        } else if (typeof xValue === "string" || typeof xValue === "number") {
          entry.name = trimLabel(String(xValue));
        } else {
          const jsonValue = JSON.stringify(xValue);
          entry.name = trimLabel(jsonValue);
        }
      } else {
        const firstKey = Object.keys(row)[0];
        const firstValue = firstKey ? String(row[firstKey]) : "Unknown";
        entry.name = trimLabel(firstValue);
      }

      yFields.forEach((field) => {
        if (row[field] !== undefined) {
          entry[field] = Number(row[field]) || 0;
        }
      });

      return entry;
    });

    const newChartConfig: ChartConfig = {};
    yFields.forEach((field, index) => {
      newChartConfig[field] = {
        label: field,
        color: COLORS[index % COLORS.length],
      };
    });
    if (xAxisField) {
      newChartConfig[xAxisField] = {
        label: xAxisField,
      };
    }

    return {
      chartData: newChartData,
      chartConfig: newChartConfig,
      yAxisFields: yFields,
    };
  }, [dataKey, data, type, dataFromContext, xAxisField, yAxisFields]);

  if (!chartData || chartData.length === 0) {
    return (
      <div className="my-4 rounded-lg border border-dashed border-yellow-200 bg-yellow-50 p-4 text-sm text-yellow-700">
        No data available for chart.
      </div>
    );
  }

  const renderAttributeChart = (): ReactElement | null => {
    switch (type) {
      case "bar":
        return (
          <BarChart data={chartData}>
            <CartesianGrid vertical={false} />
            <XAxis
              dataKey="name"
              tickLine={false}
              axisLine={false}
              tickMargin={8}
              label={
                xAxisTitle
                  ? {
                      value: xAxisTitle,
                      position: "insideBottom",
                      offset: -10,
                    }
                  : undefined
              }
            />
            <YAxis
              tickLine={false}
              axisLine={false}
              tickMargin={8}
              label={
                yAxisTitle
                  ? { value: yAxisTitle, angle: -90, position: "insideLeft" }
                  : undefined
              }
            />
            <Tooltip
              cursor={false}
              content={<ChartTooltipContent indicator="dot" />}
            />
            <Legend />
            {fields.map((field, index) => (
              <Bar
                key={field}
                dataKey={field}
                fill={
                  chartConfig[field]?.color ?? COLORS[index % COLORS.length]
                }
                radius={4}
              />
            ))}
          </BarChart>
        );
      case "line":
        return (
          <LineChart data={chartData}>
            <CartesianGrid vertical={false} />
            <XAxis
              dataKey="name"
              tickLine={false}
              axisLine={false}
              tickMargin={8}
              label={
                xAxisTitle
                  ? {
                      value: xAxisTitle,
                      position: "insideBottom",
                      offset: -10,
                    }
                  : undefined
              }
            />
            <YAxis
              tickLine={false}
              axisLine={false}
              tickMargin={8}
              label={
                yAxisTitle
                  ? { value: yAxisTitle, angle: -90, position: "insideLeft" }
                  : undefined
              }
            />
            <Tooltip
              cursor={false}
              content={<ChartTooltipContent indicator="dot" />}
            />
            <Legend />
            {fields.map((field, index) => (
              <Line
                key={field}
                type="monotone"
                dataKey={field}
                stroke={
                  chartConfig[field]?.color ?? COLORS[index % COLORS.length]
                }
                strokeWidth={2}
                dot={false}
              />
            ))}
          </LineChart>
        );
      case "pie":
      case "doughnut": {
        const firstField = fields[0];
        if (!firstField) return null;

        const pieData = chartData.map((row) => ({
          name: row.name, // Trimmed name for display
          value: Number(row[firstField]) || 0,
        }));

        return (
          <PieChart>
            <Tooltip content={<ChartTooltipContent hideLabel />} />
            <Pie
              data={pieData}
              dataKey="value"
              nameKey="name"
              cx="50%"
              cy="50%"
              outerRadius={90}
              innerRadius={type === "doughnut" ? 60 : 0}
              labelLine={false}
              label={({ name, percent }) =>
                `${name} ${(Number(percent) * 100).toFixed(0)}%`
              }
            >
              {pieData.map((entry, index) => (
                <Cell
                  key={`cell-${index}`}
                  fill={COLORS[index % COLORS.length]}
                />
              ))}
            </Pie>
            <Legend />
          </PieChart>
        );
      }
      default:
        return null;
    }
  };

  const chartElement = renderAttributeChart();

  if (!chartElement) {
    return (
      <div className="my-4 rounded-lg border border-dashed border-red-200 bg-red-50 p-4 text-sm text-red-700">
        Unsupported chart type: {type}
      </div>
    );
  }

  return (
    <div className="my-4 overflow-hidden rounded-lg border bg-white">
      {title && (
        <h4 className="border-b bg-gray-50 p-4 font-medium text-gray-900">
          {title}
        </h4>
      )}
      <div className="p-4">
        <ChartContainer
          config={chartConfig}
          className="aspect-auto h-[320px] w-full"
        >
          {chartElement}
        </ChartContainer>
      </div>
    </div>
  );
}
