"use client";

import { FileText, Globe, LogOut, Plus, User } from "lucide-react";
import { signOut, useSession } from "next-auth/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import * as React from "react";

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
  const { data: chats, isLoading } = api.chatHistory.getUserChats.useQuery();

  // Get the 5 most recent chats
  const recentChats = chats?.slice(0, 5) ?? [];

  const handleSignOut = () => {
    void signOut({ callbackUrl: "/auth/login" });
  };

  return (
    <Sidebar variant="sidebar" {...props}>
      <SidebarHeader className="border-b px-4 py-3">
        <div className="flex items-center gap-2">
          <div className="flex size-6 items-center justify-center rounded">
            <DataCrispy className="text-white" />
          </div>
          <span className="text-base font-semibold">DataCrispy</span>
        </div>
      </SidebarHeader>
      <SidebarContent className="px-3 py-4">
        {/* New Chat Button */}
        <div className="mb-4">
          <SidebarMenuButton
            className="w-full justify-start gap-2 bg-blue-600 text-white hover:bg-blue-700 hover:text-white"
            asChild
          >
            <Link href="/chat/new">
              <Plus className="size-4" />
              <span>New chat</span>
            </Link>
          </SidebarMenuButton>
        </div>
        {/* 
       
        <SidebarGroup>
          <Collapsible defaultOpen={false} className="group/collapsible">
            <CollapsibleTrigger asChild>
              <SidebarMenuButton className="w-full justify-start hover:bg-gray-100">
                <ChevronRight className="size-4 transition-transform group-data-[state=open]/collapsible:rotate-90" />
                <Folder className="size-4" />
                <span>Folders</span>
              </SidebarMenuButton>
            </CollapsibleTrigger>
            <CollapsibleContent>
              <SidebarMenuSub className="mt-1 ml-6">
              </SidebarMenuSub>
            </CollapsibleContent>
          </Collapsible>
        </SidebarGroup> 
        
        */}

        {/* Reports Section */}
        <SidebarGroup>
          <SidebarMenuButton
            className="w-full justify-between hover:bg-gray-100"
            disabled
          >
            <div className="flex items-center gap-2">
              <FileText className="size-4" />
              <span>Reports</span>
            </div>
            <span className="text-xs text-gray-400">soon</span>
          </SidebarMenuButton>
        </SidebarGroup>

        {/* Recents Section */}
        <SidebarGroup className="mt-6">
          <SidebarGroupLabel className="px-2 text-xs font-semibold text-gray-500 uppercase">
            Recents
          </SidebarGroupLabel>
          <SidebarMenu className="mt-2">
            {isLoading ? (
              <SidebarMenuItem>
                <div className="px-2 py-1.5 text-sm text-gray-500">
                  Loading...
                </div>
              </SidebarMenuItem>
            ) : recentChats.length === 0 ? (
              <SidebarMenuItem>
                <div className="px-2 py-1.5 text-sm text-gray-500">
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
                      className="hover:bg-gray-100"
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

        {/* Spacer to push footer to bottom */}
        <div className="flex-1" />

        {/* Connectors Section */}
        <SidebarGroup className="border-t pt-4">
          <SidebarMenuButton
            asChild
            className="w-full justify-start hover:bg-gray-100"
          >
            <Link href="/connections">
              <Globe className="size-4" />
              <span>Connectors</span>
            </Link>
          </SidebarMenuButton>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter className="border-t p-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Avatar className="h-9 w-9">
              <div className="flex h-full w-full items-center justify-center rounded-full bg-blue-600 text-sm font-semibold text-white">
                {session?.user?.name?.charAt(0)?.toUpperCase() ?? "D"}
              </div>
            </Avatar>
            <div className="flex flex-col">
              <span className="text-sm font-medium">
                {session?.user?.name ?? "Duygu"}
              </span>
              <span className="text-xs text-gray-500">
                {session?.user?.tier
                  ? session.user.tier.charAt(0).toUpperCase() +
                    session.user.tier.slice(1) +
                    " plan"
                  : "Free plan"}
              </span>
            </div>
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button className="flex size-8 items-center justify-center rounded hover:bg-gray-100">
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
                  <a
                    href={`/portal?customer_id=${session?.user?.id}&theme=light`}
                    className="flex cursor-pointer items-center"
                  >
                    <FileText className="mr-2 size-4" />
                    Customer Portal
                  </a>
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onClick={handleSignOut}
                className="cursor-pointer text-red-600 focus:text-red-600"
              >
                <LogOut className="mr-2 size-4" />
                Sign out
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </SidebarFooter>
    </Sidebar>
  );
}
