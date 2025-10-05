"use client";

import { Check, Loader2, RefreshCw, Search, Trash2 } from "lucide-react";
import { useState } from "react";
import { DiGoogleAnalytics } from "react-icons/di";
import { FaFacebookF, FaLinkedin, FaTwitter } from "react-icons/fa";
import { SiPosthog } from "react-icons/si";
import { Button } from "~/components/ui/button";
import { Card } from "~/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import { api, type RouterOutputs } from "~/trpc/react";
import {
  useCreateConnection,
  useDeleteConnection,
  useGetConnectCard,
  useRefreshStatus,
  useSyncConnection,
} from "./utils/mutations";
const sources = [
  {
    id: "google_analytics_4",
    name: "Google Analytics 4",
    description: "Track website traffic and user behavior.",
    logo: DiGoogleAnalytics,
    serviceName: "google_analytics_4",
    tier: "free",
  },
  {
    id: "linkedin_company_pages",
    name: "LinkedIn Ads",
    description: "Analyze ad spend and performance.",
    logo: FaLinkedin,
    serviceName: "linkedin_company_pages",
    tier: "free",
  },
  {
    id: "facebook_ads",
    name: "Facebook Ads",
    description: "Monitor campaign results and audience data.",
    logo: FaFacebookF,
    serviceName: "facebook_ads",
    tier: "free",
  },
  {
    id: "twitter_ads",
    name: "Twitter Ads",
    description: "Track social media advertising performance.",
    logo: FaTwitter,
    serviceName: "twitter_ads",
    tier: "free",
  },
  {
    id: "posthog",
    name: "PostHog",
    description: "Product analytics and feature management.",
    logo: SiPosthog,
    serviceName: "posthog",
    tier: "free",
  },
];

interface ConnectorCardProps {
  connector: (typeof sources)[0];
  isConnected: boolean;
  isAuthenticating: boolean;
  onConnect: () => void;
  connectionData?: RouterOutputs["connections"]["list"][0];
  onSync?: (connectionId: string) => void;
  onComplete?: (connectionId: string) => void;
  onDelete?: (connectionId: string) => void;
  isSyncing?: boolean;
  isCompleting?: boolean;
  isDeleting?: boolean;
}

const ConnectorCard = ({
  connector,
  isConnected,
  isAuthenticating,
  onConnect,
  connectionData,
  onSync,
  onComplete,
  onDelete,
  isSyncing,
  isCompleting,
  isDeleting,
}: ConnectorCardProps) => {
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);

  // Check if connection is incomplete
  const isIncomplete = connectionData?.status.setup_state === "incomplete";

  // Check if sync button should be shown
  const canSync =
    connectionData?.status.setup_state === "connected" &&
    connectionData?.status.schema_status === "ready" &&
    connectionData?.status.sync_state === "scheduled";

  // Check if currently syncing from API status
  const isSyncingFromStatus = connectionData?.status.sync_state === "syncing";

  // Format last sync date
  const formatLastSync = (dateString?: string) => {
    if (!dateString) return null;
    try {
      const date = new Date(dateString);
      const now = new Date();
      const diffInMs = now.getTime() - date.getTime();
      const diffInMinutes = Math.floor(diffInMs / 60000);
      const diffInHours = Math.floor(diffInMinutes / 60);
      const diffInDays = Math.floor(diffInHours / 24);

      if (diffInMinutes < 1) return "Just now";
      if (diffInMinutes < 60) return `${diffInMinutes}m ago`;
      if (diffInHours < 24) return `${diffInHours}h ago`;
      if (diffInDays < 7) return `${diffInDays}d ago`;
      return date.toLocaleDateString();
    } catch {
      return null;
    }
  };

  const lastSyncText = formatLastSync(connectionData?.last_synced ?? undefined);

  const handleDeleteConfirm = () => {
    if (onDelete && connectionData) {
      onDelete(connectionData.id);
      setShowDeleteDialog(false);
    }
  };

  return (
    <>
      <Card className="relative flex flex-col items-center gap-3 p-6 transition-all hover:shadow-md">
        {isConnected && onDelete && (
          <Button
            variant="ghost"
            size="icon"
            className="absolute top-2 right-2 h-8 w-8 text-gray-400 hover:text-red-600"
            onClick={() => setShowDeleteDialog(true)}
            disabled={isDeleting}
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        )}
        <connector.logo className="h-10 w-10" />
        <h3 className="text-center text-lg font-semibold">{connector.name}</h3>
        <p className="text-center text-sm text-gray-600">
          {connector.description}
        </p>
        {isIncomplete && (
          <div className="flex items-center gap-2 text-xs text-amber-600">
            <span>⚠️ Incomplete setup</span>
          </div>
        )}
        {isConnected && isSyncingFromStatus && (
          <div className="flex items-center gap-2 text-xs text-blue-600">
            <Loader2 className="h-3 w-3 animate-spin" />
            <span>Syncing in progress...</span>
          </div>
        )}
        {isConnected &&
          !isSyncingFromStatus &&
          !isIncomplete &&
          lastSyncText && (
            <p className="text-xs text-gray-500">Last synced: {lastSyncText}</p>
          )}
        <Button
          className="mt-2 w-full"
          variant={isConnected ? "secondary" : "default"}
          onClick={onConnect}
          disabled={isConnected || isAuthenticating}
        >
          {isAuthenticating ? (
            <>
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              Connecting...
            </>
          ) : isConnected ? (
            <>
              <Check className="mr-2 h-4 w-4" />
              Connected
            </>
          ) : (
            "Connect"
          )}
        </Button>
        {isIncomplete && onComplete && (
          <Button
            className="w-full"
            variant="default"
            onClick={() => onComplete(connectionData.id)}
            disabled={isCompleting}
          >
            {isCompleting ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                Loading...
              </>
            ) : (
              "Complete Connection"
            )}
          </Button>
        )}
        {canSync && onSync && (
          <Button
            className="w-full"
            variant="outline"
            onClick={() => onSync(connectionData.id)}
            disabled={Boolean(isSyncing) || Boolean(isSyncingFromStatus)}
          >
            {isSyncing ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                Syncing...
              </>
            ) : (
              "Sync Data"
            )}
          </Button>
        )}
      </Card>

      <Dialog open={showDeleteDialog} onOpenChange={setShowDeleteDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete Connection</DialogTitle>
            <DialogDescription>
              Are you sure you want to delete this connection? This will remove
              all data from Fivetran, your database, and BigQuery. This action
              cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setShowDeleteDialog(false)}
              disabled={isDeleting}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={handleDeleteConfirm}
              disabled={isDeleting}
            >
              {isDeleting ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Deleting...
                </>
              ) : (
                "Delete"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};

export default function Connections() {
  const [searchQuery, setSearchQuery] = useState("");
  const [refreshingStatus, setRefreshingStatus] = useState(false);

  const { data: connectionList = [] } = api.connections.list.useQuery(
    undefined,
    { refetchInterval: 10000 },
  );

  // Use custom mutation hooks with toasts
  const createConnection = useCreateConnection();
  const syncConnection = useSyncConnection();
  const getConnectCard = useGetConnectCard();
  const deleteConnection = useDeleteConnection();
  const refreshStatus = useRefreshStatus();
  const syncAll = api.connections.syncConnections.useMutation();

  const handleConnect = (serviceName: string) => {
    createConnection.mutate({ serviceName });
  };

  const handleSync = (connectionId: string) => {
    syncConnection.mutate({ connectionId });
  };

  const handleComplete = (connectionId: string) => {
    getConnectCard.mutate({ connectionId });
  };

  const handleDelete = (connectionId: string) => {
    deleteConnection.mutate({ connectionId });
  };

  const handleRefreshAll = async () => {
    if (connectionList.length === 0) return;

    setRefreshingStatus(true);
    try {
      // Refresh status for all connections
      await Promise.all(
        connectionList.map((conn) =>
          refreshStatus.mutateAsync({ connectionId: conn.id }),
        ),
      );
      console.log("All connection statuses refreshed successfully");
    } catch (error) {
      console.error("Failed to refresh statuses:", error);
    } finally {
      setRefreshingStatus(false);
    }
  };
  const handleSyncAll = async () => {
    await syncAll.mutateAsync();
  };

  const filteredSources = sources.filter(
    (source) =>
      source.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      source.description.toLowerCase().includes(searchQuery.toLowerCase()),
  );

  const connectedSources = filteredSources.filter((source) =>
    connectionList.some((conn) => conn.serviceName === source.serviceName),
  );

  const recommendedSources = filteredSources.filter(
    (source) =>
      source.tier === "free" &&
      !connectionList.some((conn) => conn.serviceName === source.serviceName),
  );

  const paidSources = filteredSources.filter(
    (source) =>
      source.tier === "paid" &&
      !connectionList.some((conn) => conn.serviceName === source.serviceName),
  );

  return (
    <main className="flex min-h-screen w-full flex-col p-8">
      <div className="mx-auto w-full max-w-7xl">
        {/* Header */}
        <div className="mb-8 flex items-center justify-between">
          <div>
            <h1 className="mb-2 text-3xl font-bold">Manage Connectors</h1>
            <p className="text-gray-600">Add or manage your data sources.</p>
          </div>
          <Button
            variant="outline"
            size="default"
            onClick={() => void handleSyncAll()}
            disabled={refreshingStatus || connectionList.length === 0}
            className="gap-2"
          >
            <RefreshCw
              className={`h-4 w-4 ${refreshingStatus ? "animate-spin" : ""}`}
            />
            Sync All
          </Button>
          <Button
            variant="outline"
            size="default"
            onClick={() => void handleRefreshAll()}
            disabled={refreshingStatus || connectionList.length === 0}
            className="gap-2"
          >
            <RefreshCw
              className={`h-4 w-4 ${refreshingStatus ? "animate-spin" : ""}`}
            />
            Refresh Status
          </Button>
        </div>

        {/* Search Bar */}
        <div className="relative mb-8">
          <Search className="absolute top-1/2 left-3 h-5 w-5 -translate-y-1/2 text-gray-400" />
          <Input
            type="text"
            placeholder="Search for a connector..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="pl-10"
          />
        </div>

        {/* Connected Connectors */}
        {connectedSources.length > 0 && (
          <div className="mb-8">
            <h2 className="mb-4 text-xl font-semibold">Connected</h2>
            <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {connectedSources.map((source) => {
                const connectionData = connectionList.find(
                  (conn) => conn.serviceName === source.serviceName,
                );
                return (
                  <ConnectorCard
                    key={source.id}
                    connector={source}
                    isConnected={true}
                    isAuthenticating={false}
                    onConnect={() => undefined}
                    connectionData={connectionData}
                    onSync={handleSync}
                    onComplete={handleComplete}
                    onDelete={handleDelete}
                    isSyncing={syncConnection.isPending}
                    isCompleting={getConnectCard.isPending}
                    isDeleting={deleteConnection.isPending}
                  />
                );
              })}
            </div>
          </div>
        )}

        {/* Recommended Connectors */}
        {recommendedSources.length > 0 && (
          <div className="mb-8">
            <h2 className="mb-4 text-xl font-semibold">Recommended</h2>
            <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {recommendedSources.map((source) => (
                <ConnectorCard
                  key={source.id}
                  connector={source}
                  isConnected={false}
                  isAuthenticating={
                    createConnection.isPending &&
                    createConnection.variables?.serviceName ===
                      source.serviceName
                  }
                  onConnect={() => handleConnect(source.serviceName)}
                />
              ))}
            </div>
          </div>
        )}

        {/* Paid Connectors */}
        {paidSources.length > 0 && (
          <div className="mb-8">
            <h2 className="mb-4 text-xl font-semibold">Paid Connectors</h2>
            <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {paidSources.map((source) => (
                <ConnectorCard
                  key={source.id}
                  connector={source}
                  isConnected={false}
                  isAuthenticating={
                    createConnection.isPending &&
                    createConnection.variables?.serviceName ===
                      source.serviceName
                  }
                  onConnect={() => handleConnect(source.serviceName)}
                />
              ))}
            </div>
          </div>
        )}

        {/* No Results */}
        {filteredSources.length === 0 && (
          <div className="py-12 text-center">
            <p className="text-gray-600">
              No connectors found matching your search.
            </p>
          </div>
        )}
      </div>
    </main>
  );
}
