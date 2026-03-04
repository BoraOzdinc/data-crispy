"use client";

import { useState } from "react";
import Link from "next/link";
import Markdown from "react-markdown";
import { toast } from "sonner";
import {
  CalendarDays,
  CheckCircle2,
  CreditCard,
  ExternalLink,
  Loader2,
  XCircle,
} from "lucide-react";

import { PageShell } from "~/components/page-shell";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "~/components/ui/card";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "~/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "~/components/ui/tabs";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "~/components/ui/table";
import { Skeleton } from "~/components/ui/skeleton";
import { api } from "~/trpc/react";

function StatusBadge({ status }: { status: string }) {
  const variant =
    status === "active"
      ? "default"
      : status === "canceled"
        ? "secondary"
        : "destructive";
  return (
    <Badge variant={variant} className="capitalize">
      {status}
    </Badge>
  );
}

function formatDate(date: Date | string | null) {
  if (!date) return "—";
  return new Date(date).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function formatAmount(cents: number | null) {
  if (cents == null) return "—";
  return `$${(cents / 100).toFixed(2)}`;
}

// --- Overview Tab ---
function OverviewTab() {
  const { data: sub, isLoading } = api.subscription.getCurrentSubscription.useQuery();
  const utils = api.useUtils();
  const [cancelOpen, setCancelOpen] = useState(false);

  const cancelMutation = api.subscription.cancelSubscription.useMutation({
    onSuccess: () => {
      toast.success("Subscription will be canceled at the end of the billing period.");
      setCancelOpen(false);
      void utils.subscription.getCurrentSubscription.invalidate();
    },
    onError: (err) => toast.error(err.message),
  });

  const reactivateMutation = api.subscription.reactivateSubscription.useMutation({
    onSuccess: () => {
      toast.success("Subscription reactivated!");
      void utils.subscription.getCurrentSubscription.invalidate();
    },
    onError: (err) => toast.error(err.message),
  });

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-48 w-full" />
      </div>
    );
  }

  if (!sub) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>No Active Subscription</CardTitle>
          <CardDescription>
            You don&apos;t have an active subscription yet.
          </CardDescription>
        </CardHeader>
        <CardFooter>
          <Button asChild>
            <Link href="/plans">View Plans</Link>
          </Button>
        </CardFooter>
      </Card>
    );
  }

  return (
    <>
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="text-2xl">{sub.productName ?? "Subscription"}</CardTitle>
              <CardDescription className="mt-1">
                {formatAmount(sub.priceAmount)}/{sub.priceInterval ?? "month"}
              </CardDescription>
            </div>
            <StatusBadge status={sub.status} />
          </div>
        </CardHeader>
        <CardContent>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex items-center gap-3 rounded-md bg-muted/50 p-3">
              <CalendarDays className="size-5 text-muted-foreground" />
              <div>
                <p className="text-sm text-muted-foreground">Next billing date</p>
                <p className="font-medium">{formatDate(sub.currentPeriodEnd)}</p>
              </div>
            </div>
            <div className="flex items-center gap-3 rounded-md bg-muted/50 p-3">
              <CreditCard className="size-5 text-muted-foreground" />
              <div>
                <p className="text-sm text-muted-foreground">Plan tier</p>
                <p className="font-medium capitalize">{sub.tier ?? "—"}</p>
              </div>
            </div>
          </div>

          {sub.cancelAtPeriodEnd && (
            <div className="mt-4 flex items-center gap-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
              <XCircle className="size-4 shrink-0" />
              <span>
                Your subscription will be canceled on{" "}
                <strong>{formatDate(sub.currentPeriodEnd)}</strong>. You can
                reactivate it before then.
              </span>
            </div>
          )}
        </CardContent>
        <CardFooter className="flex gap-3">
          {sub.cancelAtPeriodEnd ? (
            <Button
              onClick={() =>
                reactivateMutation.mutate({ subscriptionId: sub.id })
              }
              disabled={reactivateMutation.isPending}
            >
              {reactivateMutation.isPending && (
                <Loader2 className="mr-2 size-4 animate-spin" />
              )}
              Reactivate Subscription
            </Button>
          ) : (
            <Button
              variant="destructive"
              onClick={() => setCancelOpen(true)}
            >
              Cancel Subscription
            </Button>
          )}
        </CardFooter>
      </Card>

      {/* Cancel Confirmation Dialog */}
      <Dialog open={cancelOpen} onOpenChange={setCancelOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Cancel Subscription</DialogTitle>
            <DialogDescription>
              Your subscription will remain active until{" "}
              <strong>{formatDate(sub.currentPeriodEnd)}</strong>. After that,
              you&apos;ll lose access to {sub.productName ?? "premium"}{" "}
              features. You can reactivate anytime before then.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline">Keep Subscription</Button>
            </DialogClose>
            <Button
              variant="destructive"
              onClick={() =>
                cancelMutation.mutate({ subscriptionId: sub.id })
              }
              disabled={cancelMutation.isPending}
            >
              {cancelMutation.isPending && (
                <Loader2 className="mr-2 size-4 animate-spin" />
              )}
              Yes, Cancel
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

// --- Change Plan Tab ---
function ChangePlanTab() {
  const { data: sub } = api.subscription.getCurrentSubscription.useQuery();
  const { data: plans, isLoading } = api.subscription.getAvailablePlans.useQuery();
  const utils = api.useUtils();
  const [selectedPlan, setSelectedPlan] = useState<{
    id: string;
    name: string;
  } | null>(null);

  const changeMutation = api.subscription.changePlan.useMutation({
    onSuccess: () => {
      toast.success("Plan changed! Changes will take effect shortly.");
      setSelectedPlan(null);
      void utils.subscription.getCurrentSubscription.invalidate();
    },
    onError: (err) => toast.error(err.message),
  });

  if (isLoading) {
    return (
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {[1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-64 w-full" />
        ))}
      </div>
    );
  }

  if (!plans?.length) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>No Plans Available</CardTitle>
          <CardDescription>
            There are no plans available at the moment.
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {plans.map((plan) => {
          const price = plan.prices[0];
          const isCurrentPlan =
            sub && plan.metadata && sub.tier === (plan.metadata as Record<string, unknown>).tier;
          const priceAmount =
            price && "priceAmount" in price ? price.priceAmount : null;
          const interval =
            price && "recurringInterval" in price
              ? (price as { recurringInterval: string }).recurringInterval
              : "month";

          return (
            <Card
              key={plan.id}
              className={`relative flex flex-col ${
                isCurrentPlan
                  ? "border-primary shadow-md"
                  : ""
              }`}
            >
              {isCurrentPlan && (
                <div className="absolute -top-3 right-4">
                  <Badge className="bg-primary text-primary-foreground">
                    Current Plan
                  </Badge>
                </div>
              )}
              <CardHeader>
                <CardTitle>{plan.name}</CardTitle>
                <CardDescription className="text-lg font-semibold text-foreground">
                  {price?.amountType === "free"
                    ? "Free"
                    : priceAmount != null
                      ? `${formatAmount(priceAmount)}/${interval}`
                      : "Contact us"}
                </CardDescription>
              </CardHeader>
              <CardContent className="flex-1">
                {plan.description && (
                  <div className="prose prose-sm dark:prose-invert max-w-none text-muted-foreground">
                    <Markdown>{plan.description}</Markdown>
                  </div>
                )}
              </CardContent>
              <CardFooter>
                {isCurrentPlan ? (
                  <div className="flex w-full items-center justify-center gap-2 text-sm text-muted-foreground">
                    <CheckCircle2 className="size-4 text-primary" />
                    Your current plan
                  </div>
                ) : sub ? (
                  <Button
                    className="w-full"
                    variant="outline"
                    onClick={() =>
                      setSelectedPlan({ id: plan.id, name: plan.name })
                    }
                  >
                    Switch to {plan.name}
                  </Button>
                ) : (
                  <Button className="w-full" asChild>
                    <Link
                      href={`/checkout?products=${plan.id}`}
                    >
                      Subscribe
                    </Link>
                  </Button>
                )}
              </CardFooter>
            </Card>
          );
        })}
      </div>

      {/* Change Plan Confirmation Dialog */}
      <Dialog
        open={!!selectedPlan}
        onOpenChange={(open) => !open && setSelectedPlan(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Change Plan</DialogTitle>
            <DialogDescription>
              You&apos;re switching from{" "}
              <strong>{sub?.productName ?? "your current plan"}</strong> to{" "}
              <strong>{selectedPlan?.name}</strong>. The change will be prorated
              and applied to your next billing cycle.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline">Cancel</Button>
            </DialogClose>
            <Button
              onClick={() => {
                if (sub && selectedPlan) {
                  changeMutation.mutate({
                    subscriptionId: sub.id,
                    newProductId: selectedPlan.id,
                  });
                }
              }}
              disabled={changeMutation.isPending}
            >
              {changeMutation.isPending && (
                <Loader2 className="mr-2 size-4 animate-spin" />
              )}
              Confirm Change
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

// --- Billing History Tab ---
function BillingHistoryTab() {
  const { data: orders, isLoading } =
    api.subscription.getBillingHistory.useQuery();

  if (isLoading) {
    return (
      <div className="space-y-2">
        {[1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-12 w-full" />
        ))}
      </div>
    );
  }

  if (!orders?.length) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>No Billing History</CardTitle>
          <CardDescription>
            Your billing history will appear here once you make a purchase.
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Billing History</CardTitle>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Date</TableHead>
              <TableHead>Description</TableHead>
              <TableHead>Amount</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="w-10" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {orders.map((order) => (
              <TableRow key={order.id}>
                <TableCell>{formatDate(order.createdAt)}</TableCell>
                <TableCell>
                  {order.productName ?? "Subscription"}{" "}
                  {order.billingReason && (
                    <span className="text-muted-foreground">
                      ({order.billingReason})
                    </span>
                  )}
                </TableCell>
                <TableCell>
                  {formatAmount(order.amount)}{" "}
                  <span className="text-xs uppercase text-muted-foreground">
                    {order.currency ?? "usd"}
                  </span>
                </TableCell>
                <TableCell>
                  <StatusBadge status={order.status ?? "paid"} />
                </TableCell>
                <TableCell>
                  {order.invoiceUrl && (
                    <a
                      href={order.invoiceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-muted-foreground hover:text-foreground"
                    >
                      <ExternalLink className="size-4" />
                    </a>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

// --- Main Page ---
export default function SubscriptionPage() {
  return (
    <PageShell title="Subscription">
      <div className="mx-auto max-w-4xl space-y-6 p-6">
        <Tabs defaultValue="overview">
          <TabsList>
            <TabsTrigger value="overview">Overview</TabsTrigger>
            <TabsTrigger value="plans">Change Plan</TabsTrigger>
            <TabsTrigger value="billing">Billing History</TabsTrigger>
          </TabsList>
          <TabsContent value="overview" className="mt-6">
            <OverviewTab />
          </TabsContent>
          <TabsContent value="plans" className="mt-6">
            <ChangePlanTab />
          </TabsContent>
          <TabsContent value="billing" className="mt-6">
            <BillingHistoryTab />
          </TabsContent>
        </Tabs>
      </div>
    </PageShell>
  );
}
