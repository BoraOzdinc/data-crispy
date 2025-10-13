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
import { Separator } from "~/components/ui/separator";
import { SidebarTrigger } from "~/components/ui/sidebar";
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
    <div className="flex min-h-screen w-full flex-col justify-center p-4">
      <header className="flex h-16 shrink-0 items-center gap-2 px-4">
        <SidebarTrigger className="-ml-1" />
        <Separator
          orientation="vertical"
          className="mr-2 data-[orientation=vertical]:h-4"
        />
      </header>
      <div className="flex w-full flex-col items-center space-y-8">
        {/* Success Icon and Header */}
        <div className="flex flex-col items-center text-center">
          <div className="mb-6 flex h-20 w-20 items-center justify-center rounded-full bg-green-100">
            <CheckCircle2 className="h-12 w-12 text-green-600" />
          </div>
          <h1 className="mb-3 text-4xl font-bold text-gray-900">
            Congratulations! 🎉
          </h1>
          <p className="text-xl text-gray-600">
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
            <div className="rounded-lg border-2 border-blue-200 bg-blue-50 p-4">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="font-semibold text-blue-900">
                    Your Subscription
                  </h4>
                  <p className="mt-1 text-sm text-blue-800">
                    <span className="font-medium capitalize">
                      {product.name}
                    </span>
                    {userTier === expectedTier ? (
                      <span className="ml-2 text-green-600">✓ Active</span>
                    ) : (
                      <span className="ml-2 text-amber-600">⏳ Processing</span>
                    )}
                  </p>
                </div>
                <div className="rounded-full bg-blue-600 px-3 py-1 text-sm font-semibold text-white capitalize">
                  {expectedTier}
                </div>
              </div>
            </div>

            {/* Next Steps Section */}
            <div className="space-y-4">
              <h3 className="flex items-center gap-2 text-lg font-semibold text-gray-900">
                <Rocket className="h-5 w-5 text-blue-600" />
                Next Steps
              </h3>
              <div className="space-y-3 rounded-lg bg-blue-50 p-4">
                <div className="flex items-start gap-3">
                  <div className="mt-1 flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full bg-blue-600 text-xs font-bold text-white">
                    1
                  </div>
                  <div>
                    <h4 className="font-semibold text-gray-900">
                      Connect Your Data Sources
                    </h4>
                    <p className="text-sm text-gray-600">
                      Before you can start chatting with your data, you need to
                      add at least one connector to your account.
                    </p>
                  </div>
                </div>
                <div className="flex items-start gap-3">
                  <div className="mt-1 flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full bg-blue-600 text-xs font-bold text-white">
                    2
                  </div>
                  <div>
                    <h4 className="font-semibold text-gray-900">
                      Wait for Data Sync
                    </h4>
                    <p className="text-sm text-gray-600">
                      Your data will sync automatically. This may take a few
                      minutes depending on your data volume.
                    </p>
                  </div>
                </div>
                <div className="flex items-start gap-3">
                  <div className="mt-1 flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full bg-blue-600 text-xs font-bold text-white">
                    3
                  </div>
                  <div>
                    <h4 className="font-semibold text-gray-900">
                      Start Analyzing
                    </h4>
                    <p className="text-sm text-gray-600">
                      Once synced, start a new chat and ask questions about your
                      data in natural language.
                    </p>
                  </div>
                </div>
              </div>
            </div>

            {/* Important Notice */}
            <div className="rounded-lg border-2 border-amber-200 bg-amber-50 p-4">
              <div className="flex items-start gap-3">
                <Database className="mt-0.5 h-5 w-5 flex-shrink-0 text-amber-600" />
                <div>
                  <h4 className="font-semibold text-amber-900">
                    Important: Add Connectors First
                  </h4>
                  <p className="mt-1 text-sm text-amber-800">
                    You won&apos;t be able to chat with your data until you add
                    at least one data connector. This is required to access and
                    analyze your data.
                  </p>
                </div>
              </div>
            </div>

            {/* Action Buttons */}
            <div className="flex flex-col gap-3 pt-4 sm:flex-row">
              <Button
                asChild
                className="flex-1 bg-blue-600 hover:bg-blue-700"
                size="lg"
              >
                <Link href="/connections">
                  <Database className="mr-2 h-5 w-5" />
                  Add Connectors Now
                </Link>
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* Footer Help Text */}
        <p className="text-center text-sm text-gray-600">
          Need help?{" "}
          <Link
            href="/support"
            className="font-medium text-blue-600 hover:underline"
          >
            Contact our support team
          </Link>
        </p>
      </div>
    </div>
  );
}
