"use client";

import { useState } from "react";
import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "~/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "~/components/ui/table";
import { api } from "~/trpc/react";

const sources = [
  { name: "GitHub", logo: "🐙", serviceName: "github" },
  { name: "AWS S3", logo: "📊", serviceName: "aws_s3" },
  { name: "Facebook Ads", logo: "📘", serviceName: "facebook_ads" },
  { name: "Twitter Ads", logo: "🐦", serviceName: "twitter_ads" },
  { name: "LinkedIn Ads", logo: "💼", serviceName: "linkedin_ads" },
  { name: "Stripe", logo: "💳", serviceName: "stripe" },
  { name: "Youtube", logo: "💳", serviceName: "youtube_analytics" },
];

export default function Connections() {
  const [dialogOpen, setDialogOpen] = useState(false);
  const { data: connectionList = [] } = api.connections.list.useQuery();
  const createConnection = api.connections.create.useMutation();

  const handleConnect = (serviceName: string) => {
    createConnection.mutate(
      { serviceName },
      {
        onSuccess: (data) => {
          window.open(data.uri, "_blank");
          setDialogOpen(false);
        },
        onError: (error) => {
          console.error("Failed to create connection:", error);
          // TODO: Show error message to user
        },
      },
    );
  };

  return (
    <main className="flex min-h-screen w-full flex-col p-4">
      <div className="max-w-8xl w-full">
        <div className="mb-6 flex items-center justify-between">
          <h1 className="text-2xl font-bold">Connections</h1>
          <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
            <DialogTrigger asChild>
              <Button size="lg">Connect New Source</Button>
            </DialogTrigger>
            <DialogContent className="max-w-2xl">
              <DialogHeader>
                <DialogTitle>Connect New Data Source</DialogTitle>
                <DialogDescription>
                  Choose a data source to connect to your account.
                </DialogDescription>
              </DialogHeader>
              <div className="grid grid-cols-2 gap-4 py-4 md:grid-cols-3">
                {sources.map((source) => (
                  <Button
                    key={source.name}
                    variant="outline"
                    className="h-20 flex-col gap-2"
                    onClick={() => handleConnect(source.serviceName)}
                    disabled={createConnection.isPending}
                  >
                    <span className="text-2xl">{source.logo}</span>
                    <span className="text-sm">{source.name}</span>
                  </Button>
                ))}
              </div>
            </DialogContent>
          </Dialog>
        </div>
        {connectionList.length === 0 ? (
          <div className="py-12 text-center">
            <p className="mb-6 text-gray-600">No data sources connected</p>
          </div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Service</TableHead>
                <TableHead>Schema</TableHead>
                <TableHead>Setup State</TableHead>
                <TableHead>Sync State</TableHead>
                <TableHead>Update State</TableHead>
                <TableHead>Schema Status</TableHead>
                <TableHead>Connection ID</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {connectionList.map((connection) => (
                <TableRow key={connection.id}>
                  <TableCell>{connection.serviceName}</TableCell>
                  <TableCell>{connection.schemaName}</TableCell>
                  <TableCell>{connection.setupState}</TableCell>
                  <TableCell>{connection.syncState}</TableCell>
                  <TableCell>{connection.updateState}</TableCell>
                  <TableCell>{connection.schemaStatus}</TableCell>
                  <TableCell>{connection.fivetranConnectionId}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>
    </main>
  );
}
