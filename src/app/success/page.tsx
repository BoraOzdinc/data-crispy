import { eq } from "drizzle-orm";
import { CheckCircle2, Database, Rocket } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";

import { Button } from "~/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "~/components/ui/card";
import { polar } from "~/lib/polar";
import { auth } from "~/server/auth";
import { db } from "~/server/db";
import { users } from "~/server/db/schema";

export default async function SuccessPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await auth();
  const checkoutId = (await searchParams).checkout_id as string;

  if (!session?.user?.id) {
    redirect("/auth/login");
  }

  // Validate checkout_id exists
  if (!checkoutId) {
    redirect("/plans");
  }

  // Get checkout details from Polar
  const checkout = await polar.checkouts.get({ id: checkoutId });

  // Verify checkout belongs to this user
  if (
    checkout.customerEmail !== session.user.email &&
    checkout.customerId !== session.user.id
  ) {
    console.error("Checkout does not belong to user");
    redirect("/plans");
  }

  // Get the product from checkout
  const productId = checkout.productId;

  if (!productId) {
    console.error("No product ID found in checkout");
    redirect("/plans");
  }

  // Fetch the product details to get metadata
  const product = await polar.products.get({ id: productId });

  // Check if product has tier metadata
  if (!product.metadata?.tier) {
    console.error("Product has no tier metadata");
    redirect("/plans");
  }

  const expectedTier =
    typeof product.metadata.tier === "string"
      ? product.metadata.tier
      : String(product.metadata.tier);

  // Get current user from database to verify tier update
  const userRecord = await db
    .select()
    .from(users)
    .where(eq(users.id, session.user.id))
    .limit(1);

  if (!userRecord[0]) {
    redirect("/auth/login");
  }

  // Verify user's tier matches the purchased product
  const userTier = userRecord[0].tier;

  if (userTier !== expectedTier) {
    console.warn(
      `User tier (${userTier}) does not match expected tier (${expectedTier}). Subscription may still be processing.`,
    );
  }

  return (
    <div className="flex min-h-screen w-full flex-col items-center justify-center bg-background p-4">
      <div className="flex w-full flex-col items-center space-y-8">
        {/* Success Icon and Header */}
        <div className="flex flex-col items-center text-center">
          <div className="mb-6 flex h-20 w-20 items-center justify-center rounded-full bg-green-100 dark:bg-green-950">
            <CheckCircle2 className="h-12 w-12 text-green-600 dark:text-green-400" />
          </div>
          <h1 className="mb-3 text-4xl font-bold text-foreground">
            Congratulations!
          </h1>
          <p className="text-xl text-muted-foreground">
            Your subscription has been activated successfully
          </p>
        </div>

        {/* Main Content Card */}
        <Card className="max-w-2xl border-2 shadow-lg">
          <CardHeader className="text-center">
            <CardTitle className="text-2xl">Welcome to Data Crispy!</CardTitle>
            <CardDescription className="text-base">
              You&apos;re now ready to unlock powerful data insights
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            {/* Subscription Info */}
            <div className="rounded-lg border-2 border-primary/30 bg-primary/5 p-4">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="font-semibold text-foreground">
                    Your Subscription
                  </h4>
                  <p className="mt-1 text-sm text-muted-foreground">
                    <span className="font-medium capitalize">
                      {product.name}
                    </span>
                    {userTier === expectedTier ? (
                      <span className="ml-2 text-green-600 dark:text-green-400">✓ Active</span>
                    ) : (
                      <span className="ml-2 text-amber-600 dark:text-amber-400">Processing...</span>
                    )}
                  </p>
                </div>
                <div className="rounded-full bg-primary px-3 py-1 text-sm font-semibold text-primary-foreground capitalize">
                  {expectedTier}
                </div>
              </div>
            </div>

            {/* Next Steps Section */}
            <div className="space-y-4">
              <h3 className="flex items-center gap-2 text-lg font-semibold text-foreground">
                <Rocket className="h-5 w-5 text-primary" />
                Next Steps
              </h3>
              <div className="space-y-3 rounded-lg bg-muted p-4">
                <div className="flex items-start gap-3">
                  <div className="mt-1 flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">
                    1
                  </div>
                  <div>
                    <h4 className="font-semibold text-foreground">
                      Connect Your Data Sources
                    </h4>
                    <p className="text-sm text-muted-foreground">
                      Before you can start chatting with your data, you need to
                      add at least one connector to your account.
                    </p>
                  </div>
                </div>
                <div className="flex items-start gap-3">
                  <div className="mt-1 flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">
                    2
                  </div>
                  <div>
                    <h4 className="font-semibold text-foreground">
                      Wait for Data Sync
                    </h4>
                    <p className="text-sm text-muted-foreground">
                      Your data will sync automatically. This may take a few
                      minutes depending on your data volume.
                    </p>
                  </div>
                </div>
                <div className="flex items-start gap-3">
                  <div className="mt-1 flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">
                    3
                  </div>
                  <div>
                    <h4 className="font-semibold text-foreground">
                      Start Analyzing
                    </h4>
                    <p className="text-sm text-muted-foreground">
                      Once synced, start a new chat and ask questions about your
                      data in natural language.
                    </p>
                  </div>
                </div>
              </div>
            </div>

            {/* Important Notice */}
            <div className="rounded-lg border-2 border-amber-300/50 bg-amber-50 p-4 dark:border-amber-600/30 dark:bg-amber-950/30">
              <div className="flex items-start gap-3">
                <Database className="mt-0.5 h-5 w-5 flex-shrink-0 text-amber-600 dark:text-amber-400" />
                <div>
                  <h4 className="font-semibold text-amber-900 dark:text-amber-300">
                    Important: Add Connectors First
                  </h4>
                  <p className="mt-1 text-sm text-amber-800 dark:text-amber-400/80">
                    You won&apos;t be able to chat with your data until you add
                    at least one data connector. This is required to access and
                    analyze your data.
                  </p>
                </div>
              </div>
            </div>

            {/* Action Buttons */}
            <div className="flex flex-col gap-3 pt-4 sm:flex-row">
              <Button asChild className="flex-1" size="lg">
                <Link href="/connections">
                  <Database className="mr-2 h-5 w-5" />
                  Add Connectors Now
                </Link>
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* Footer Help Text */}
        <p className="text-center text-sm text-muted-foreground">
          Need help?{" "}
          <Link
            href="/support"
            className="font-medium text-primary hover:underline"
          >
            Contact our support team
          </Link>
        </p>
      </div>
    </div>
  );
}
