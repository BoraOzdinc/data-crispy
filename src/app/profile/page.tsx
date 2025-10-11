import { eq } from "drizzle-orm";
import { redirect } from "next/navigation";

import { Avatar, AvatarFallback, AvatarImage } from "~/components/ui/avatar";
import { Button } from "~/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "~/components/ui/card";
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
    <div className="container mx-auto py-8">
      <div className="mx-auto max-w-2xl space-y-6">
        <Card>
          <CardHeader>
            <CardTitle>Profile</CardTitle>
            <CardDescription>
              Manage your account settings and subscription
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            <div className="flex items-center space-x-4">
              <Avatar className="h-16 w-16">
                <AvatarImage
                  src={userData.image ?? undefined}
                  alt={userData.name ?? "User"}
                />
                <AvatarFallback>
                  {userData.name?.charAt(0)?.toUpperCase() ??
                    userData.email.charAt(0).toUpperCase()}
                </AvatarFallback>
              </Avatar>
              <div>
                <h3 className="text-lg font-semibold">
                  {userData.name ?? "No name"}
                </h3>
                <p className="text-muted-foreground">{userData.email}</p>
              </div>
            </div>

            <div className="space-y-2">
              <h4 className="text-sm font-medium">Subscription Tier</h4>
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground text-sm capitalize">
                  {userData.tier}
                </span>

                <Button asChild>
                  <a
                    href={`http://localhost:3000/portal?customer_id=${userData.polarCustomerId}&theme=light`}
                  >
                    Customer Portal
                  </a>
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
