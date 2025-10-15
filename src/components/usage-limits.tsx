"use client";

import { Database, MessageSquare } from "lucide-react";

import { Card, CardContent, CardHeader, CardTitle } from "~/components/ui/card";
import { Progress } from "~/components/ui/progress";

interface UsageLimitsProps {
  chatMessagesToday: number;
  totalConnections: number;
}

export function UsageLimits({
  chatMessagesToday,
  totalConnections,
}: UsageLimitsProps) {
  const chatLimit = 10;
  const connectionLimit = 1;

  const chatPercentage = (chatMessagesToday / chatLimit) * 100;
  const connectionPercentage = (totalConnections / connectionLimit) * 100;

  return (
    <div className="space-y-4">
      <h3 className="text-lg font-semibold">Usage Limits</h3>

      {/* Chat Messages Limit */}
      <Card>
        <CardHeader className="flex flex-row items-center space-y-0 pb-2">
          <CardTitle className="text-sm font-medium">
            Daily Chat Messages
          </CardTitle>
          <MessageSquare className="text-muted-foreground h-4 w-4" />
        </CardHeader>
        <CardContent>
          <div className="text-2xl font-bold">
            {chatMessagesToday} / {chatLimit}
          </div>
          <Progress value={chatPercentage} className="mt-2" />
          <p className="text-muted-foreground mt-1 text-xs">
            Resets daily at midnight
          </p>
        </CardContent>
      </Card>

      {/* Connections Limit */}
      <Card>
        <CardHeader className="flex flex-row items-center space-y-0 pb-2">
          <CardTitle className="text-sm font-medium">
            Data Connections
          </CardTitle>
          <Database className="text-muted-foreground h-4 w-4" />
        </CardHeader>
        <CardContent>
          <div className="text-2xl font-bold">
            {totalConnections} / {connectionLimit}
          </div>
          <Progress value={connectionPercentage} className="mt-2" />
          <p className="text-muted-foreground mt-1 text-xs">
            Maximum connections allowed
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
