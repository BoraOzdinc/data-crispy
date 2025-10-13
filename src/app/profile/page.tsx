import { eq } from "drizzle-orm";
import { redirect } from "next/navigation";

import { Avatar, AvatarFallback, AvatarImage } from "~/components/ui/avatar";
import { Button } from "~/components/ui/button";
import { Separator } from "~/components/ui/separator";
import { SidebarTrigger } from "~/components/ui/sidebar";
import { auth } from "~/server/auth";
import { db } from "~/server/db";
import { users } from "~/server/db/schema";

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

  return (
    <div className="flex min-h-screen flex-col">
      <header className="flex h-16 shrink-0 items-center gap-2 px-4">
        <SidebarTrigger className="-ml-1" />
        <Separator
          orientation="vertical"
          className="mr-2 data-[orientation=vertical]:h-4"
        />
      </header>

      <main className="flex-1 p-6">
        <div className="mx-auto max-w-4xl space-y-8">
          {/* Header Section */}
          <div className="space-y-2">
            <h2 className="text-3xl font-bold tracking-tight">Your Profile</h2>
            <p className="text-muted-foreground">
              Manage your account settings and subscription
            </p>
          </div>

          {/* Profile Information Card */}
          <div className="bg-card rounded-lg border p-6 shadow-sm">
            <h3 className="mb-4 text-xl font-semibold">Account Information</h3>
            <div className="flex items-center space-x-4">
              <Avatar className="h-20 w-20">
                <AvatarImage
                  src={userData.image ?? undefined}
                  alt={userData.name ?? "User"}
                />
                <AvatarFallback className="text-xl">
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
          <div className="bg-card rounded-lg border p-6 shadow-sm">
            <h3 className="mb-4 text-xl font-semibold">Subscription</h3>
            <div className="space-y-4">
              <div className="bg-muted/50 flex flex-col gap-4 rounded-md p-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-muted-foreground text-sm font-medium">
                    Current Plan
                  </p>
                  <p className="text-2xl font-bold capitalize">
                    {userData.tier}
                  </p>
                </div>
                <Button asChild size="lg" className="w-full sm:w-auto">
                  <a
                    href={`http://localhost:3000/portal?customer_id=${userData.polarCustomerId}&theme=light`}
                  >
                    Manage Subscription
                  </a>
                </Button>
              </div>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
