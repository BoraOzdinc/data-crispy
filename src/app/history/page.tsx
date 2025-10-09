"use client";

import { formatDistanceToNow } from "date-fns";
import { MessageSquare, Trash2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Button } from "~/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "~/components/ui/card";
import { Input } from "~/components/ui/input";
import { api } from "~/trpc/react";

export default function HistoryPage() {
  const [searchQuery, setSearchQuery] = useState("");
  const utils = api.useUtils();

  const { data: chats, isLoading } = api.chatHistory.getUserChats.useQuery();

  const deleteChat = api.chatHistory.deleteChat.useMutation({
    onSuccess: () => {
      void utils.chatHistory.getUserChats.invalidate();
    },
  });

  const filteredChats = chats?.filter((chat) =>
    (chat.title ?? "Untitled Chat")
      .toLowerCase()
      .includes(searchQuery.toLowerCase()),
  );

  const handleDelete = async (chatId: string, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();

    if (confirm("Are you sure you want to delete this chat?")) {
      await deleteChat.mutateAsync({ chatId });
    }
  };

  return (
    <div className="container mx-auto p-6">
      <div className="mb-8">
        <h1 className="mb-2 text-3xl font-bold">Chat History</h1>
        <p className="text-muted-foreground">
          View and manage all your conversations
        </p>
      </div>

      <div className="mb-6">
        <Input
          placeholder="Search chats..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className="max-w-md"
        />
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center py-12">
          <div className="text-center">
            <div className="mb-4 inline-block h-8 w-8 animate-spin rounded-full border-4 border-solid border-gray-800 border-r-transparent"></div>
            <p className="text-muted-foreground">Loading chats...</p>
          </div>
        </div>
      ) : filteredChats && filteredChats.length === 0 ? (
        <Card>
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
                <Card className="transition-shadow hover:shadow-lg">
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
                        onClick={(e) => handleDelete(chat.id, e)}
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
  );
}
