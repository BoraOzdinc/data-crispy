"use client";

import type { ReactElement, ReactNode } from "react";
import { Children, useMemo } from "react";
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
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

type ChartType = "bar" | "line" | "pie" | "doughnut";

interface ChartContent {
  title?: string;
  chartType: ChartType;
  data: {
    labels: string[];
    datasets: Array<{
      label?: string;
      data: Array<number | null | undefined>;
    }>;
  };
}

interface StreamdownChartProps {
  children?: ReactNode;
}

// A consistent color palette for charts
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
    console.error("Failed to parse chart JSON", error, text);
    return null;
  }
}

function isValidChartContent(value: unknown): value is ChartContent {
  if (!value || typeof value !== "object") return false;
  const chart = value as Partial<ChartContent>;
  return (
    typeof chart.chartType === "string" &&
    Array.isArray(chart.data?.labels) &&
    Array.isArray(chart.data?.datasets)
  );
}

export function StreamdownChart({ children }: StreamdownChartProps) {
  const content = useMemo(
    () => extractJsonFromChildren<ChartContent>(children),
    [children],
  );

  if (!isValidChartContent(content)) {
    return (
      <div className="my-4 rounded-lg border border-dashed border-red-200 bg-red-50 p-4 text-sm text-red-700">
        Unable to render chart. The provided data format is invalid.
      </div>
    );
  }

  const datasets = content.data.datasets.length
    ? content.data.datasets
    : [{ label: content.title ?? "Series", data: [] }];

  const datasetKeys = datasets.map((dataset, index) => ({
    key: dataset.label ?? `Series ${index + 1}`,
    color: COLORS[index % COLORS.length],
  }));

  const chartData = content.data.labels.map((label, labelIndex) => {
    const entry: Record<string, string | number> = { name: label };
    datasetKeys.forEach(({ key }, datasetIndex) => {
      const value = datasets[datasetIndex]?.data?.[labelIndex];
      entry[key] = typeof value === "number" ? value : Number(value ?? 0);
    });
    return entry;
  });

  const hasData = chartData.some((row) =>
    datasetKeys.some(({ key }) => {
      const value = row[key];
      return typeof value === "number" && !Number.isNaN(value);
    }),
  );

  if (!hasData) {
    return (
      <div className="my-4 rounded-lg border border-dashed border-yellow-200 bg-yellow-50 p-4 text-sm text-yellow-700">
        Chart data is empty.
      </div>
    );
  }

  const tooltipCursor =
    content.chartType === "pie" || content.chartType === "doughnut"
      ? undefined
      : { fill: "var(--muted)" };

  const tooltipProps = {
    cursor: tooltipCursor,
    contentStyle: {
      backgroundColor: "var(--background)",
      borderColor: "var(--border)",
    },
  } as const;

  const renderChart = (): ReactElement | null => {
    const chartType = content.chartType;
    switch (chartType) {
      case "bar":
        return (
          <BarChart data={chartData}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} />
            <XAxis dataKey="name" tickLine={false} axisLine={false} />
            <YAxis tickLine={false} axisLine={false} allowDecimals />
            <Tooltip {...tooltipProps} />
            <Legend />
            {datasetKeys.map(({ key, color }) => (
              <Bar key={key} dataKey={key} fill={color} radius={[4, 4, 0, 0]} />
            ))}
          </BarChart>
        );
      case "line":
        return (
          <LineChart data={chartData}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} />
            <XAxis dataKey="name" tickLine={false} axisLine={false} />
            <YAxis tickLine={false} axisLine={false} allowDecimals />
            <Tooltip {...tooltipProps} />
            <Legend />
            {datasetKeys.map(({ key, color }) => (
              <Line
                key={key}
                type="monotone"
                dataKey={key}
                stroke={color}
                strokeWidth={2}
                dot={false}
              />
            ))}
          </LineChart>
        );
      case "pie":
      case "doughnut": {
        const primaryDataset = datasets[0] ?? { data: [] };
        const pieData = content.data.labels.map((label, index) => ({
          name: label,
          value: Number(primaryDataset.data?.[index] ?? 0),
        }));

        return (
          <PieChart>
            <Tooltip {...tooltipProps} />
            <Pie
              data={pieData}
              cx="50%"
              cy="50%"
              labelLine={false}
              label={({ name, percent }) => {
                const labelName =
                  typeof name === "string" ? name : String(name);
                if (typeof percent === "number") {
                  return `${labelName} ${(percent * 100).toFixed(0)}%`;
                }
                return labelName;
              }}
              outerRadius={90}
              innerRadius={chartType === "doughnut" ? 60 : 0}
              dataKey="value"
            >
              {pieData.map((entry, index) => (
                <Cell key={entry.name} fill={COLORS[index % COLORS.length]} />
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

  const chartElement = renderChart();

  if (!chartElement) {
    return (
      <div className="my-4 rounded-lg border border-dashed border-red-200 bg-red-50 p-4 text-sm text-red-700">
        Unsupported chart type: {content.chartType}
      </div>
    );
  }

  return (
    <div className="my-4 rounded-lg border bg-white p-4">
      {content.title && (
        <h4 className="mb-4 text-center font-medium text-gray-900">
          {content.title}
        </h4>
      )}
      <ResponsiveContainer width="100%" height={320}>
        {chartElement}
      </ResponsiveContainer>
    </div>
  );
}
