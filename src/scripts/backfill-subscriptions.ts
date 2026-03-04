/**
 * One-time backfill script to populate local subscriptions and orders tables
 * from Polar API for all existing users with a polarCustomerId.
 *
 * Usage: npx tsx src/scripts/backfill-subscriptions.ts
 */

import "dotenv/config";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { Polar } from "@polar-sh/sdk";

import * as schema from "../server/db/schema";

const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) {
  console.error("DATABASE_URL not set");
  process.exit(1);
}

const conn = postgres(DATABASE_URL);
const db = drizzle(conn, { schema });

const polar = new Polar({
  server: (process.env.POLAR_ENV as "production" | "sandbox") ?? "production",
  accessToken: process.env.POLAR_ACCESS_TOKEN ?? "",
});

async function backfill() {
  console.log("Fetching users with polarCustomerId...");

  const usersWithPolar = await db
    .select({
      id: schema.users.id,
      polarCustomerId: schema.users.polarCustomerId,
      tier: schema.users.tier,
    })
    .from(schema.users)
    .where(eq(schema.users.polarCustomerId, schema.users.polarCustomerId)); // not null

  // Filter to users that actually have a polarCustomerId
  const eligibleUsers = usersWithPolar.filter((u) => u.polarCustomerId);
  console.log(`Found ${eligibleUsers.length} users with Polar customer IDs.`);

  let subsInserted = 0;
  let ordersInserted = 0;

  for (const user of eligibleUsers) {
    console.log(`\nProcessing user ${user.id} (customer: ${user.polarCustomerId})...`);

    // Backfill subscriptions
    try {
      const subsResult = await polar.subscriptions.list({
        customerId: user.polarCustomerId!,
        limit: 100,
      });

      for (const sub of subsResult.result.items) {
        const priceInfo = sub.prices[0];
        const priceAmount =
          priceInfo && "priceAmount" in priceInfo
            ? (priceInfo as { priceAmount: number }).priceAmount
            : sub.amount;
        const interval = sub.recurringInterval;
        const tierValue = sub.product?.metadata?.tier
          ? String(sub.product.metadata.tier)
          : user.tier;

        await db
          .insert(schema.subscriptions)
          .values({
            userId: user.id,
            polarSubscriptionId: sub.id,
            polarProductId: sub.productId,
            status: sub.status,
            currentPeriodStart: sub.currentPeriodStart,
            currentPeriodEnd: sub.currentPeriodEnd,
            cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
            canceledAt: sub.canceledAt,
            productName: sub.product?.name ?? null,
            priceAmount: priceAmount,
            priceInterval: interval,
            tier: tierValue ?? null,
          })
          .onConflictDoNothing({ target: schema.subscriptions.polarSubscriptionId });

        subsInserted++;
      }
    } catch (err) {
      console.error(`  Error fetching subscriptions for user ${user.id}:`, err);
    }

    // Backfill orders
    try {
      const ordersResult = await polar.orders.list({
        customerId: user.polarCustomerId!,
        limit: 100,
      });

      for (const order of ordersResult.result.items) {
        // Try to find the local subscription ID by matching Polar subscription ID
        let localSubId: string | null = null;
        if (order.subscriptionId) {
          const localSub = await db.query.subscriptions.findFirst({
            where: eq(
              schema.subscriptions.polarSubscriptionId,
              order.subscriptionId,
            ),
          });
          localSubId = localSub?.id ?? null;
        }

        await db
          .insert(schema.orders)
          .values({
            userId: user.id,
            polarOrderId: order.id,
            subscriptionId: localSubId,
            amount: order.totalAmount,
            currency: order.currency,
            status: order.status,
            productName: order.product?.name ?? null,
            billingReason: order.billingReason ?? null,
            invoiceUrl: null,
            createdAt: order.createdAt,
          })
          .onConflictDoNothing({ target: schema.orders.polarOrderId });

        ordersInserted++;
      }
    } catch (err) {
      console.error(`  Error fetching orders for user ${user.id}:`, err);
    }
  }

  console.log(`\nBackfill complete!`);
  console.log(`  Subscriptions inserted: ${subsInserted}`);
  console.log(`  Orders inserted: ${ordersInserted}`);

  await conn.end();
}

backfill().catch((err) => {
  console.error("Backfill failed:", err);
  process.exit(1);
});
