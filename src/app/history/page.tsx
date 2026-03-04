"use client";

import { formatDistanceToNow } from "date-fns";
import { Loader2, MessageSquare, Search, Trash2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { PageShell } from "~/components/page-shell";
import { Button } from "~/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "~/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import { api } from "~/trpc/react";

export default function HistoryPage() {
  const [searchQuery, setSearchQuery] = useState("");
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [chatToDelete, setChatToDelete] = useState<string | null>(null);
  const utils = api.useUtils();

  const { data: chats, isLoading } = api.chatHistory.getUserChats.useQuery();

  const deleteChat = api.chatHistory.deleteChat.useMutation({
    onSuccess: () => {
      void utils.chatHistory.getUserChats.invalidate();
      setDeleteDialogOpen(false);
      setChatToDelete(null);
    },
  });

  const filteredChats = chats?.filter((chat) =>
    (chat.title ?? "Untitled Chat")
      .toLowerCase()
      .includes(searchQuery.toLowerCase()),
  );

  const handleDeleteClick = (chatId: string, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setChatToDelete(chatId);
    setDeleteDialogOpen(true);
  };

  const handleDeleteConfirm = async () => {
    if (chatToDelete) {
      await deleteChat.mutateAsync({ chatId: chatToDelete });
    }
  };

  return (
    <PageShell title="Chat History">
      <div className="p-6">
        <div className="mb-6">
          <p className="mb-4 text-muted-foreground">
            View and manage all your conversations
          </p>
          <div className="relative max-w-md">
            <Search className="absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              placeholder="Search chats..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-9"
            />
          </div>
        </div>

        {isLoading ? (
          <div className="flex items-center justify-center py-12">
            <div className="text-center">
              <Loader2 className="mx-auto mb-4 h-8 w-8 animate-spin text-primary" />
              <p className="text-muted-foreground">Loading chats...</p>
            </div>
          </div>
        ) : filteredChats && filteredChats.length === 0 ? (
          <Card className="border-dashed">
            <CardContent className="flex flex-col items-center justify-center py-12">
              <MessageSquare className="text-muted-foreground mb-4 h-12 w-12" />
              <p className="text-muted-foreground mb-4">
                {searchQuery
                  ? "No chats found matching your search"
                  : "No chat history yet"}
              </p>
              {!searchQuery && (
                <Button asChild>
                  <Link href="/chat/new">Start a New Chat</Link>
                </Button>
              )}
            </CardContent>
          </Card>
        ) : (
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {filteredChats?.map((chat) => {
              const lastMessage = chat.messages?.[0];
              const lastMessageText =
                lastMessage?.role === "user"
                  ? lastMessage.msgText
                  : (lastMessage?.msgText ?? "AI response");

              return (
                <Link key={chat.id} href={`/chat/${chat.id}`}>
                  <Card className="transition-all hover:border-primary/20 hover:shadow-lg">
                    <CardHeader>
                      <div className="flex items-start justify-between">
                        <div className="flex-1 pr-2">
                          <CardTitle className="line-clamp-1 text-lg">
                            {chat.title ?? "Untitled Chat"}
                          </CardTitle>
                          <CardDescription className="mt-1">
                            {formatDistanceToNow(new Date(chat.updatedAt), {
                              addSuffix: true,
                            })}
                          </CardDescription>
                        </div>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="text-muted-foreground hover:text-destructive -mt-2 -mr-2 h-8 w-8"
                          onClick={(e) => handleDeleteClick(chat.id, e)}
                          disabled={deleteChat.isPending}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    </CardHeader>
                    {lastMessageText && (
                      <CardContent>
                        <p className="text-muted-foreground line-clamp-2 text-sm">
                          {lastMessageText}
                        </p>
                      </CardContent>
                    )}
                  </Card>
                </Link>
              );
            })}
          </div>
        )}
      </div>

      <Dialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete Chat</DialogTitle>
            <DialogDescription>
              Are you sure you want to delete this chat? This action cannot be
              undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setDeleteDialogOpen(false)}
              disabled={deleteChat.isPending}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => void handleDeleteConfirm()}
              disabled={deleteChat.isPending}
            >
              {deleteChat.isPending ? (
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
    </PageShell>
  );
}
