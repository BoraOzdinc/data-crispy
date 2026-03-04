"use client";

import { Check, Database, Loader2, Search, Zap } from "lucide-react";
import { cn } from "~/lib/utils";

const steps = [
  { key: "search", label: "Searching for relevant data...", icon: Search },
  { key: "connect", label: "Checking your connections...", icon: Database },
  { key: "query", label: "Running query...", icon: Zap },
  { key: "generate", label: "Generating response...", icon: Loader2 },
];

function getStepIndex(status: string): number {
  const lower = status.toLowerCase();
  if (lower.includes("searching") || lower.includes("finding")) return 0;
  if (lower.includes("checking") || lower.includes("connection")) return 1;
  if (lower.includes("running") || lower.includes("query") || lower.includes("executing")) return 2;
  if (lower.includes("generating") || lower.includes("response") || lower.includes("analysis")) return 3;
  return -1;
}

export function AIThinkingIndicator({ status }: { status: string }) {
  const currentStepIndex = getStepIndex(status);

  return (
    <div className="flex items-start gap-3">
      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-muted font-semibold text-foreground">
        AI
      </div>
      <div className="w-full max-w-xs rounded-lg border bg-card px-4 py-3 text-foreground shadow-sm lg:max-w-3xl">
        <div className="space-y-2">
          {steps.map((step, i) => {
            const StepIcon = step.icon;
            return (
              <div
                key={step.key}
                className={cn(
                  "flex items-center gap-2 text-sm transition-opacity duration-300",
                  i <= currentStepIndex ? "opacity-100" : "opacity-30",
                )}
              >
                {i < currentStepIndex ? (
                  <Check className="h-4 w-4 text-green-500" />
                ) : i === currentStepIndex ? (
                  <Loader2 className="h-4 w-4 animate-spin text-primary" />
                ) : (
                  <StepIcon className="h-4 w-4 text-muted-foreground" />
                )}
                <span>{step.label}</span>
              </div>
            );
          })}
          {currentStepIndex === -1 && (
            <div className="flex items-center gap-2 text-sm">
              <Loader2 className="h-4 w-4 animate-spin text-primary" />
              <span>{status || "Thinking..."}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
