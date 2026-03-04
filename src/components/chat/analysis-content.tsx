"use client";

import { Streamdown } from "streamdown";
import type { ChatResponse } from "~/lib/chat/types";
import { DataVisualization } from "./data-visualization";

export function AnalysisContent({ response }: { response: ChatResponse }) {
  return (
    <div className="mt-3 space-y-3">
      {response.generatedInsights && (
        <div className="rounded-lg border bg-muted p-3">
          <h4 className="mb-2 text-xs font-semibold text-foreground">
            Generated Insights
          </h4>
          <div className="prose prose-sm max-w-none text-xs">
            <Streamdown>{response.generatedInsights}</Streamdown>
          </div>
        </div>
      )}

      {response.data.map((dataItem, index) => (
        <DataVisualization
          key={`${dataItem.dataType}-${index}`}
          dataItem={dataItem}
          index={index}
          cardClassName="rounded-lg bg-card p-3 shadow-sm"
        />
      ))}
    </div>
  );
}
