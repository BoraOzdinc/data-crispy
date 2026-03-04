"use client";

import {
  Clock,
  FileText,
  Globe,
  LogOut,
  MessageSquare,
  Plus,
  User,
} from "lucide-react";
import { signOut, useSession } from "next-auth/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import * as React from "react";

import { ThemeToggle } from "~/components/theme-toggle";
import { Avatar } from "~/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "~/components/ui/sidebar";
import { api } from "~/trpc/react";
import DataCrispy from "./DataCrispyLogo";

export function AppSidebar({ ...props }: React.ComponentProps<typeof Sidebar>) {
  const pathname = usePathname();
  const { data: session } = useSession();
  const { data: chats, isLoading } = api.chatHistory.getUserChats.useQuery(undefined, {
    staleTime: 60 * 1000,
    gcTime: 10 * 60 * 1000,
  });

  // Get the 5 most recent chats
  const recentChats = chats?.slice(0, 5) ?? [];

  const handleSignOut = () => {
    void signOut({ callbackUrl: "/auth/login" });
  };

  const navItems = [
    { href: "/chat/new", icon: MessageSquare, label: "Chat" },
    { href: "/history", icon: Clock, label: "History" },
    { href: "/connections", icon: Globe, label: "Connectors" },
  ];

  return (
    <Sidebar variant="sidebar" {...props}>
      <SidebarHeader className="border-b px-4 py-3">
        <div className="flex items-center gap-2">
          <div className="flex size-6 items-center justify-center rounded">
            <DataCrispy className="text-primary" />
          </div>
          <span className="text-base font-semibold">DataCrispy</span>
        </div>
      </SidebarHeader>
      <SidebarContent className="px-3 py-4">
        {/* New Chat Button */}
        <div className="mb-4">
          <SidebarMenuButton
            className="w-full justify-start gap-2 bg-primary text-primary-foreground hover:bg-primary/90 hover:text-primary-foreground"
            asChild
          >
            <Link href="/chat/new">
              <Plus className="size-4" />
              <span>New chat</span>
            </Link>
          </SidebarMenuButton>
        </div>

        {/* Navigation */}
        <SidebarGroup>
          <SidebarGroupLabel className="px-2 text-xs font-semibold text-muted-foreground uppercase">
            Navigation
          </SidebarGroupLabel>
          <SidebarMenu className="mt-1">
            {navItems.map((item) => (
              <SidebarMenuItem key={item.href}>
                <SidebarMenuButton
                  asChild
                  isActive={
                    pathname === item.href ||
                    (item.href === "/chat/new" && pathname.startsWith("/chat"))
                  }
                  className="transition-colors hover:bg-accent"
                >
                  <Link href={item.href}>
                    <item.icon className="size-4" />
                    <span>{item.label}</span>
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
            ))}
          </SidebarMenu>
        </SidebarGroup>

        {/* Reports Section */}
        <SidebarGroup>
          <SidebarMenuButton
            className="w-full justify-between hover:bg-accent"
            disabled
          >
            <div className="flex items-center gap-2">
              <FileText className="size-4" />
              <span>Reports</span>
            </div>
            <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
              soon
            </span>
          </SidebarMenuButton>
        </SidebarGroup>

        {/* Recents Section */}
        <SidebarGroup className="mt-4">
          <SidebarGroupLabel className="px-2 text-xs font-semibold text-muted-foreground uppercase">
            Recents
          </SidebarGroupLabel>
          <SidebarMenu className="mt-1">
            {isLoading ? (
              <SidebarMenuItem>
                <div className="px-2 py-1.5 text-sm text-muted-foreground">
                  Loading...
                </div>
              </SidebarMenuItem>
            ) : recentChats.length === 0 ? (
              <SidebarMenuItem>
                <div className="px-2 py-1.5 text-sm text-muted-foreground">
                  No chats yet
                </div>
              </SidebarMenuItem>
            ) : (
              <>
                {recentChats.map((chat) => (
                  <SidebarMenuItem key={chat.id}>
                    <SidebarMenuButton
                      asChild
                      isActive={pathname === `/chat/${chat.id}`}
                      className="transition-colors hover:bg-accent"
                    >
                      <Link href={`/chat/${chat.id}`}>
                        <span className="truncate text-sm">
                          {chat.title ?? "Untitled Chat"}
                        </span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
              </>
            )}
          </SidebarMenu>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter className="border-t p-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Avatar className="h-9 w-9">
              <div className="flex h-full w-full items-center justify-center rounded-full bg-primary text-sm font-semibold text-primary-foreground">
                {session?.user?.name?.charAt(0)?.toUpperCase() ?? "D"}
              </div>
            </Avatar>
            <div className="flex flex-col">
              <span className="text-sm font-medium">
                {session?.user?.name ?? "Duygu"}
              </span>
              <span className="text-xs text-muted-foreground">
                {session?.user?.tier
                  ? session.user.tier.charAt(0).toUpperCase() +
                    session.user.tier.slice(1) +
                    " plan"
                  : "Free plan"}
              </span>
            </div>
          </div>
          <div className="flex items-center gap-1">
            <ThemeToggle />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button className="flex size-8 items-center justify-center rounded transition-colors hover:bg-accent">
                  <User className="size-4" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-48">
                <DropdownMenuLabel>My Account</DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem asChild>
                  <Link href="/profile" className="cursor-pointer">
                    <User className="mr-2 size-4" />
                    Profile
                  </Link>
                </DropdownMenuItem>
                {session?.user?.tier !== "beta" && (
                  <DropdownMenuItem asChild>
                    <Link
                      href="/subscription"
                      className="flex cursor-pointer items-center"
                    >
                      <FileText className="mr-2 size-4" />
                      Manage Subscription
                    </Link>
                  </DropdownMenuItem>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onClick={handleSignOut}
                  className="cursor-pointer text-destructive focus:text-destructive"
                >
                  <LogOut className="mr-2 size-4" />
                  Sign out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </SidebarFooter>
    </Sidebar>
  );
}
