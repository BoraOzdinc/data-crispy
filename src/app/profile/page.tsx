import { and, eq } from "drizzle-orm";
import Link from "next/link";
import { redirect } from "next/navigation";

import { Avatar, AvatarFallback, AvatarImage } from "~/components/ui/avatar";
import { Button } from "~/components/ui/button";
import { Separator } from "~/components/ui/separator";
import { SidebarTrigger } from "~/components/ui/sidebar";
import { UsageLimits } from "~/components/usage-limits";
import { auth } from "~/server/auth";
import { db } from "~/server/db";
import { connections, users, userUsage } from "~/server/db/schema";

export default async function ProfilePage() {
  const session = await auth();

  if (!session?.user?.id) {
    redirect("/auth/login");
  }

  const user = await db
    .select()
    .from(users)
    .where(eq(users.id, session.user.id))
    .limit(1);

  if (!user[0]) {
    redirect("/auth/login");
  }

  const userData = user[0];

  // Fetch usage data for beta users
  let usageData = null;
  try {
    const today = new Date().toISOString().split("T")[0]!; // YYYY-MM-DD format

    // Get today's chat usage
    const todayUsage = await db
      .select({ chatMessages: userUsage.chatMessages })
      .from(userUsage)
      .where(and(eq(userUsage.userId, userData.id), eq(userUsage.date, today)))
      .limit(1);

    const chatMessagesToday = todayUsage[0]?.chatMessages ?? 0;

    // Get total connections
    const userConnections = await db.query.connections.findMany({
      where: eq(connections.userId, userData.id),
    });

    usageData = {
      chatMessagesToday,
      totalConnections: userConnections.length,
      tier: userData.tier ?? "free",
    };
  } catch (error) {
    console.error("Error fetching usage data:", error);
    usageData = {
      chatMessagesToday: 0,
      totalConnections: 0,
      tier: userData.tier ?? "free",
    };
  }

  return (
    <div className="flex h-screen flex-col bg-background">
      <header className="flex h-14 shrink-0 items-center gap-2 border-b bg-background/80 px-4 backdrop-blur-sm">
        <SidebarTrigger className="-ml-1" />
        <Separator
          orientation="vertical"
          className="mr-2 data-[orientation=vertical]:h-4"
        />
        <h1 className="text-lg font-semibold text-foreground">Your Profile</h1>
      </header>

      <main className="flex-1 overflow-y-auto p-6">
        <div className="mx-auto max-w-4xl space-y-8">
          {/* Profile Information Card */}
          <div className="rounded-lg border bg-card p-6 shadow-sm">
            <h3 className="mb-4 text-xl font-semibold">Account Information</h3>
            <div className="flex items-center space-x-4">
              <Avatar className="h-20 w-20 ring-2 ring-primary/20 ring-offset-2 ring-offset-background">
                <AvatarImage
                  src={userData.image ?? undefined}
                  alt={userData.name ?? "User"}
                />
                <AvatarFallback className="bg-primary text-lg text-primary-foreground">
                  {userData.name?.charAt(0)?.toUpperCase() ??
                    userData.email.charAt(0).toUpperCase()}
                </AvatarFallback>
              </Avatar>
              <div className="flex-1">
                <h4 className="text-xl font-semibold">
                  {userData.name ?? "No name"}
                </h4>
                <p className="text-muted-foreground">{userData.email}</p>
              </div>
            </div>
          </div>

          {/* Subscription Card */}
          <div className="rounded-lg border bg-card p-6 shadow-sm">
            <h3 className="mb-4 text-xl font-semibold">Subscription</h3>
            <div className="space-y-4">
              <div className="flex flex-col gap-4 rounded-md bg-muted/50 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-sm font-medium text-muted-foreground">
                    Current Plan
                  </p>
                  <p className="text-2xl font-bold capitalize">
                    {userData.tier}
                  </p>
                </div>
                {userData.tier !== "beta" && (
                  <Button asChild size="lg" className="w-full sm:w-auto">
                    <Link href="/subscription">
                      Manage Subscription
                    </Link>
                  </Button>
                )}
              </div>

              {/* Usage Limits for Beta Users */}
              {userData.tier === "beta" && usageData && (
                <div className="mt-6">
                  <UsageLimits
                    chatMessagesToday={usageData.chatMessagesToday}
                    totalConnections={usageData.totalConnections}
                  />
                </div>
              )}
            </div>
          </div>

          {/* Usage Limits Card */}
          {usageData && (
            <div className="rounded-lg border bg-card p-6 shadow-sm">
              <h3 className="mb-4 text-xl font-semibold">Usage Limits</h3>
              <UsageLimits
                chatMessagesToday={usageData.chatMessagesToday}
                totalConnections={usageData.totalConnections}
              />
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
