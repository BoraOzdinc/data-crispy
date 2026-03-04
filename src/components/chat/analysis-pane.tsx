"use client";

import { Streamdown } from "streamdown";
import { Skeleton } from "~/components/ui/skeleton";
import { useChat } from "~/lib/chat/chat-context";
import { DataVisualization } from "./data-visualization";

export function AnalysisPane() {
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
    const hasInsights =
      latestResponse.generatedInsights &&
      latestResponse.generatedInsights.trim() !== "";
    const hasData = latestResponse.data.some(
      (d) => Array.isArray(d.data) && d.data.length > 0,
    );

    if (!hasInsights && !hasData) {
      return (
        <div className="flex h-full items-center justify-center text-center">
          <div>
            <h2 className="text-xl font-semibold text-foreground">
              Analysis & Insights
            </h2>
            <p className="text-muted-foreground">
              Your generated insights, charts, and tables will appear here.
            </p>
          </div>
        </div>
      );
    }

    return (
      <div className="animate-in fade-in slide-in-from-bottom-4 duration-500 space-y-6">
        {hasInsights && (
          <div className="rounded-lg bg-card p-6 shadow-sm">
            <h3 className="mb-4 text-lg font-semibold text-foreground">
              Generated Insights
            </h3>
            <div className="prose prose-sm max-w-none">
              <Streamdown>{latestResponse.generatedInsights!}</Streamdown>
            </div>
          </div>
        )}

        <div className="space-y-4">
          {latestResponse.data.map((dataItem, index) => (
            <DataVisualization
              key={`${dataItem.dataType}-${index}`}
              dataItem={dataItem}
              index={index}
            />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full items-center justify-center text-center">
      <div>
        <h2 className="text-xl font-semibold text-foreground">
          Analysis & Insights
        </h2>
        <p className="text-muted-foreground">
          Your generated insights, charts, and tables will appear here.
        </p>
      </div>
    </div>
  );
}
