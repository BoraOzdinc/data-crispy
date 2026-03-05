"use client";

import { StreamdownChart } from "~/components/streamdown-chart";
import { StreamdownTable } from "~/components/streamdown-table";

interface DataItem {
  dataType: string;
  chartTitle: string;
  data: Record<string, unknown>[];
}

function inferChartType(dataType: string): "bar" | "line" | "pie" | "doughnut" {
  if (dataType.includes("pie")) return "pie";
  if (dataType.includes("line")) return "line";
  if (dataType.includes("doughnut")) return "doughnut";
  return "bar";
}

function findNameField(fields: string[], _sampleData: Record<string, unknown>): string | undefined {
  return fields.find(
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
}

function findXAxisField(fields: string[]): string | undefined {
  return fields.find(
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
}

export function DataVisualization({
  dataItem,
  index,
  cardClassName = "rounded-lg bg-card p-6 shadow-sm",
}: {
  dataItem: DataItem;
  index: number;
  cardClassName?: string;
}) {
  const { dataType, chartTitle, data: dataArray } = dataItem;

  if (!Array.isArray(dataArray) || dataArray.length === 0) {
    return null;
  }

  // Handle table data
  if (dataType === "table_data" || dataType === "final_data") {
    return (
      <div key={`${dataType}-${index}`} className={cardClassName}>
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

  // Handle chart data
  if (dataType.includes("chart_data")) {
    const chartType = inferChartType(dataType);
    const sampleData = dataArray[0];

    if (sampleData && typeof sampleData === "object") {
      const fields = Object.keys(sampleData);

      if (chartType === "pie" || chartType === "doughnut") {
        const nameField = findNameField(fields, sampleData);
        const valueField = fields.find(
          (f) => f !== nameField && typeof sampleData[f] === "number",
        );

        if (nameField && valueField) {
          return (
            <div key={`${dataType}-${index}`} className={cardClassName}>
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
        const xField = findXAxisField(fields);
        const yFields = fields.filter(
          (f) => f !== xField && typeof sampleData[f] === "number",
        );

        if (xField && yFields.length > 0) {
          return (
            <div key={`${dataType}-${index}`} className={cardClassName}>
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

  // Fallback: show as table
  return (
    <div key={`${dataType}-${index}`} className={cardClassName}>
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
}
