import { toast } from "sonner";
import { api } from "~/trpc/react";

function formatError(error: { message: string }): string {
    return error.message || "An unexpected error occurred";
}

export function useCreateConnection() {
    const utils = api.useUtils();

    return api.connections.create.useMutation({
        onMutate: () => {
            toast.loading("Creating connection...", {
                id: "create-connection",
            });
        },
        onSuccess: (data) => {
            toast.success("Connection created successfully! Redirecting to setup...", {
                id: "create-connection",
            });
            void utils.connections.list.invalidate();

            // Open connect card in new window
            if (data.uri) {
                window.open(data.uri, "_blank");
            }
        },
        onError: (error) => {
            toast.error(formatError(error), {
                id: "create-connection",
            });
        },
    });
}

export function useSyncConnection() {
    const utils = api.useUtils();

    return api.connections.sync.useMutation({
        onMutate: () => {
            toast.loading("Triggering data sync...", {
                id: "sync-connection",
            });
        },
        onSuccess: () => {
            toast.success("Data sync triggered successfully!", {
                id: "sync-connection",
            });
            void utils.connections.list.invalidate();
        },
        onError: (error) => {
            toast.error(formatError(error), {
                id: "sync-connection",
            });
        },
    });
}

export function useGetConnectCard() {
    const utils = api.useUtils();

    return api.connections.getConnectCard.useMutation({
        onMutate: () => {
            toast.loading("Loading connection setup...", {
                id: "get-connect-card",
            });
        },
        onSuccess: (data) => {
            toast.success("Opening connection setup...", {
                id: "get-connect-card",
            });
            void utils.connections.list.invalidate();

            // Open connect card in new window
            if (data.uri) {
                window.open(data.uri, "_blank");
            }
        },
        onError: (error) => {
            toast.error(formatError(error), {
                id: "get-connect-card",
            });
        },
    });
}

export function useDeleteConnection() {
    const utils = api.useUtils();

    return api.connections.delete.useMutation({
        onMutate: () => {
            toast.loading("Deleting connection...", {
                id: "delete-connection",
            });
        },
        onSuccess: () => {
            toast.success("Connection deleted successfully!", {
                id: "delete-connection",
            });
            void utils.connections.list.invalidate();
        },
        onError: (error) => {
            toast.error(formatError(error), {
                id: "delete-connection",
            });
        },
    });
}

export function useRefreshStatus() {
    const utils = api.useUtils();

    return api.connections.refreshStatus.useMutation({
        onMutate: () => {
            toast.loading("Refreshing connection status...", {
                id: "refresh-status",
            });
        },
        onSuccess: () => {
            toast.success("Status refreshed successfully!", {
                id: "refresh-status",
            });
            void utils.connections.list.invalidate();
        },
        onError: (error) => {
            toast.error(formatError(error), {
                id: "refresh-status",
            });
        },
    });
}
