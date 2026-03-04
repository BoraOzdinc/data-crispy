import { and, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { polar } from "~/lib/polar";
import { createTRPCRouter, protectedProcedure } from "~/server/api/trpc";
import { subscriptions, orders } from "~/server/db/schema";

export const subscriptionRouter = createTRPCRouter({
  getCurrentSubscription: protectedProcedure.query(async ({ ctx }) => {
    const sub = await ctx.db.query.subscriptions.findFirst({
      where: and(
        eq(subscriptions.userId, ctx.session.user.id),
        inArray(subscriptions.status, ["active", "canceled"]),
      ),
      orderBy: [desc(subscriptions.createdAt)],
    });

    if (!sub) return null;

    return {
      id: sub.id,
      status: sub.status,
      tier: sub.tier,
      productName: sub.productName,
      priceAmount: sub.priceAmount,
      priceInterval: sub.priceInterval,
      currentPeriodEnd: sub.currentPeriodEnd,
      cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
      canceledAt: sub.canceledAt,
    };
  }),

  getBillingHistory: protectedProcedure.query(async ({ ctx }) => {
    return ctx.db.query.orders.findMany({
      where: eq(orders.userId, ctx.session.user.id),
      orderBy: [desc(orders.createdAt)],
      limit: 50,
    });
  }),

  getAvailablePlans: protectedProcedure.query(async () => {
    const products = await polar.products.list({ isArchived: false });

    return products.result.items
      .map((product) => ({
        id: product.id,
        name: product.name,
        description: product.description,
        prices: product.prices,
        metadata: product.metadata,
      }))
      .sort((a, b) => {
        const aPrice =
          a.prices[0] && "priceAmount" in a.prices[0]
            ? a.prices[0].priceAmount
            : 0;
        const bPrice =
          b.prices[0] && "priceAmount" in b.prices[0]
            ? b.prices[0].priceAmount
            : 0;
        return aPrice - bPrice;
      });
  }),

  cancelSubscription: protectedProcedure
    .input(z.object({ subscriptionId: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const sub = await ctx.db.query.subscriptions.findFirst({
        where: and(
          eq(subscriptions.id, input.subscriptionId),
          eq(subscriptions.userId, ctx.session.user.id),
        ),
      });

      if (!sub) throw new Error("Subscription not found");

      await polar.subscriptions.update({
        id: sub.polarSubscriptionId,
        subscriptionUpdate: { cancelAtPeriodEnd: true },
      });

      await ctx.db
        .update(subscriptions)
        .set({
          cancelAtPeriodEnd: true,
          canceledAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(subscriptions.id, input.subscriptionId));

      return { success: true };
    }),

  reactivateSubscription: protectedProcedure
    .input(z.object({ subscriptionId: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const sub = await ctx.db.query.subscriptions.findFirst({
        where: and(
          eq(subscriptions.id, input.subscriptionId),
          eq(subscriptions.userId, ctx.session.user.id),
        ),
      });

      if (!sub) throw new Error("Subscription not found");

      await polar.subscriptions.update({
        id: sub.polarSubscriptionId,
        subscriptionUpdate: { cancelAtPeriodEnd: false },
      });

      await ctx.db
        .update(subscriptions)
        .set({
          cancelAtPeriodEnd: false,
          canceledAt: null,
          status: "active",
          updatedAt: new Date(),
        })
        .where(eq(subscriptions.id, input.subscriptionId));

      return { success: true };
    }),

  changePlan: protectedProcedure
    .input(
      z.object({
        subscriptionId: z.string(),
        newProductId: z.string(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const sub = await ctx.db.query.subscriptions.findFirst({
        where: and(
          eq(subscriptions.id, input.subscriptionId),
          eq(subscriptions.userId, ctx.session.user.id),
        ),
      });

      if (!sub) throw new Error("Subscription not found");

      await polar.subscriptions.update({
        id: sub.polarSubscriptionId,
        subscriptionUpdate: { productId: input.newProductId },
      });

      // Local record will be updated by the webhook
      return { success: true };
    }),
});
