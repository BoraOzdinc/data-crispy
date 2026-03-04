// api/webhook/polar/route.ts
import { Webhooks } from "@polar-sh/nextjs";
import { eq } from "drizzle-orm";
import { polar } from "~/lib/polar";

import { db } from "~/server/db";
import { orders, subscriptions, users } from "~/server/db/schema";

export const POST = Webhooks({
    webhookSecret: process.env.POLAR_WEBHOOK_SECRET!,
    onCustomerCreated: async (customer) => {
        try {
            // Check if customer has email
            if (!customer.data.email) {
                console.error('No email found in customer payload');
                return;
            }

            // Check if customer has ID
            if (!customer.data.id) {
                console.error('No customer ID found in customer payload');
                return;
            }

            // Find user by email
            const existing_user = await db
                .select()
                .from(users)
                .where(eq(users.email, customer.data.email))
                .limit(1);

            if (!existing_user[0]) {
                console.error(`No user found with email: ${customer.data.email}`);
                return;
            }

            // Check if user already has a polar customer ID
            if (existing_user[0].polarCustomerId) {
                if (existing_user[0].polarCustomerId === customer.data.id) {
                    console.log(`User ${customer.data.email} already has this polar customer ID`);
                    return;
                } else {
                    console.warn(`User ${customer.data.email} has different polar customer ID. Existing: ${existing_user[0].polarCustomerId}, New: ${customer.data.id}`);
                }
            }

            // Update user with polar customer ID
            await db
                .update(users)
                .set({ polarCustomerId: customer.data.id })
                .where(eq(users.email, customer.data.email));

            console.log(`Successfully linked polar customer ${customer.data.id} to user ${customer.data.email}`);

        } catch (error) {
            console.error('Error in onCustomerCreated:', error);
            // Optionally, you could throw the error to make the webhook fail and retry
            // throw error;
        }
    },
    onCustomerUpdated: async (customer) => {
        try {
            // Check if customer has ID
            if (!customer.data.id) {
                console.error('No customer ID found in customer update payload');
                return;
            }

            // Find user by polar customer ID
            const existing_user = await db
                .select()
                .from(users)
                .where(eq(users.polarCustomerId, customer.data.id))
                .limit(1);

            if (!existing_user[0]) {
                console.error(`No user found with polar customer ID: ${customer.data.id}`);
                return;
            }

            // Prepare update data
            const updateData: {
                email?: string;
                name?: string;
            } = {};

            let hasUpdates = false;

            // Update email if it has changed and is provided
            if (customer.data.email && customer.data.email !== existing_user[0].email) {
                // Check if the new email already exists for another user
                const emailCheck = await db
                    .select()
                    .from(users)
                    .where(eq(users.email, customer.data.email))
                    .limit(1);

                if (emailCheck[0] && emailCheck[0].id !== existing_user[0].id) {
                    console.error(`Email ${customer.data.email} already exists for another user`);
                    return;
                }

                updateData.email = customer.data.email;
                hasUpdates = true;
                console.log(`Updating email for user ${existing_user[0].email} to ${customer.data.email}`);
            }

            // Update name if it has changed and is provided
            if (customer.data.name && customer.data.name !== existing_user[0].name) {
                updateData.name = customer.data.name;
                hasUpdates = true;
                console.log(`Updating name for user ${existing_user[0].email} to ${customer.data.name}`);
            }

            // Only update if there are actual changes
            if (hasUpdates) {
                await db
                    .update(users)
                    .set(updateData)
                    .where(eq(users.polarCustomerId, customer.data.id));

                console.log(`Successfully updated customer data for user with polar ID ${customer.data.id}`);
            } else {
                console.log(`No updates needed for customer ${customer.data.id}`);
            }

        } catch (error) {
            console.error('Error in onCustomerUpdated:', error);
            // Optionally, you could throw the error to make the webhook fail and retry
            // throw error;
        }
    },
    onSubscriptionCreated: async (payload) => {
        try {
            // Fetch plans dynamically
            const plans = await polar.products.list({ isArchived: false });

            // Check if customer has external ID
            if (!payload.data.customer?.externalId) {
                console.error('No external customer ID found in subscription payload');
                return;
            }

            // Find the user by external ID
            const subscribed_user = await db
                .select()
                .from(users)
                .where(eq(users.id, payload.data.customer.externalId))
                .limit(1);

            if (!subscribed_user[0]) {
                console.error(`No user found with external ID: ${payload.data.customer.externalId}`);
                return;
            }

            // Check if product ID exists in payload
            if (!payload.data.productId) {
                console.error('No product ID found in subscription payload');
                return;
            }

            // Find the plan that matches the subscription's product ID
            const subscribedPlan = plans.result.items.find(
                (plan) => plan.id === payload.data.productId
            );

            if (!subscribedPlan) {
                console.error(`No plan found with product ID: ${payload.data.productId}`);
                return;
            }

            // Check if plan has tier metadata
            if (!subscribedPlan.metadata?.tier) {
                console.error(`Plan ${subscribedPlan.name} (${subscribedPlan.id}) has no tier metadata`);
                return;
            }

            // Extract and validate tier value
            const tierValue = typeof subscribedPlan.metadata.tier === 'string'
                ? subscribedPlan.metadata.tier
                : String(subscribedPlan.metadata.tier);

            // Validate tier value is not empty
            if (!tierValue.trim()) {
                console.error(`Empty tier value found for plan ${subscribedPlan.name}`);
                return;
            }

            // Check if customer ID is provided for polar customer linking
            if (!payload.data.customer?.id) {
                console.error('No polar customer ID found in subscription payload');
                return;
            }

            // Prepare update data
            const updateData: { tier: string; polarCustomerId?: string } = {
                tier: tierValue,
            };

            // Add polar customer ID if not already set
            if (!subscribed_user[0].polarCustomerId) {
                updateData.polarCustomerId = payload.data.customer.id;
                console.log(`Adding polar customer ID for user ${subscribed_user[0].email}`);
            } else if (subscribed_user[0].polarCustomerId !== payload.data.customer.id) {
                console.warn(`User ${subscribed_user[0].email} has different polar customer ID. Existing: ${subscribed_user[0].polarCustomerId}, New: ${payload.data.customer.id}`);
            }

            // Update user with tier and polar customer ID
            await db
                .update(users)
                .set(updateData)
                .where(eq(users.id, payload.data.customer.externalId));

            // Upsert local subscription record
            const priceData = subscribedPlan.prices?.[0];
            await db.insert(subscriptions).values({
                userId: payload.data.customer.externalId,
                polarSubscriptionId: payload.data.id,
                polarProductId: payload.data.productId,
                status: "active",
                currentPeriodStart: payload.data.currentPeriodStart ? new Date(payload.data.currentPeriodStart) : null,
                currentPeriodEnd: payload.data.currentPeriodEnd ? new Date(payload.data.currentPeriodEnd) : null,
                cancelAtPeriodEnd: false,
                productName: subscribedPlan.name,
                priceAmount: priceData && 'priceAmount' in priceData ? priceData.priceAmount : null,
                priceInterval: priceData && 'recurringInterval' in priceData ? priceData.recurringInterval : null,
                tier: tierValue,
            }).onConflictDoUpdate({
                target: subscriptions.polarSubscriptionId,
                set: { status: "active", tier: tierValue, productName: subscribedPlan.name, updatedAt: new Date() },
            });

            console.log(`Successfully created subscription for user ${subscribed_user[0].email} with tier ${tierValue}`);

        } catch (error) {
            console.error('Error in onSubscriptionCreated:', error);
        }
    },
    onSubscriptionUpdated: async (payload) => {
        try {
            // Fetch plans dynamically instead of using hardcoded IDs
            const plans = await polar.products.list({ isArchived: false });

            // Check if customer has a polar customer ID
            if (!payload.data.customer?.id) {
                console.error('No customer ID found in subscription payload');
                return;
            }

            // Find user by polar customer ID
            const subscribed_user = await db
                .select()
                .from(users)
                .where(eq(users.polarCustomerId, payload.data.customer.id))
                .limit(1);

            if (!subscribed_user[0]) {
                console.error(`No user found with polar customer ID: ${payload.data.customer.id}`);
                return;
            }

            // Check if product ID exists in payload
            if (!payload.data.productId) {
                console.error('No product ID found in subscription payload');
                return;
            }

            // Find the plan that matches the subscription's product ID
            const subscribedPlan = plans.result.items.find(
                (plan) => plan.id === payload.data.productId
            );

            if (!subscribedPlan) {
                console.error(`No plan found with product ID: ${payload.data.productId}`);
                return;
            }

            // Check if plan has tier metadata
            if (!subscribedPlan.metadata?.tier) {
                console.error(`Plan ${subscribedPlan.name} (${subscribedPlan.id}) has no tier metadata`);
                return;
            }

            // Extract and validate tier value
            const tierValue = typeof subscribedPlan.metadata.tier === 'string'
                ? subscribedPlan.metadata.tier
                : String(subscribedPlan.metadata.tier);

            // Validate tier value is not empty
            if (!tierValue.trim()) {
                console.error(`Empty tier value found for plan ${subscribedPlan.name}`);
                return;
            }

            // Check if user already has this tier
            if (subscribed_user[0].tier === tierValue) {
                console.log(`User ${subscribed_user[0].email} already has tier ${tierValue}, no update needed`);
                return;
            }

            // Prepare update data
            const updateData: { tier: string; polarCustomerId?: string } = {
                tier: tierValue,
            };

            // Add polar customer ID if not already set (safety check)
            if (!subscribed_user[0].polarCustomerId) {
                updateData.polarCustomerId = payload.data.customer.id;
                console.log(`Adding missing polar customer ID for user ${subscribed_user[0].email}`);
            }

            // Update user tier
            await db
                .update(users)
                .set(updateData)
                .where(eq(users.id, subscribed_user[0].id));

            // Update local subscription record
            await db.update(subscriptions).set({
                status: payload.data.status ?? "active",
                polarProductId: payload.data.productId,
                currentPeriodStart: payload.data.currentPeriodStart ? new Date(payload.data.currentPeriodStart) : undefined,
                currentPeriodEnd: payload.data.currentPeriodEnd ? new Date(payload.data.currentPeriodEnd) : undefined,
                productName: subscribedPlan.name,
                tier: tierValue,
                updatedAt: new Date(),
            }).where(eq(subscriptions.polarSubscriptionId, payload.data.id));

            console.log(`Successfully updated user ${subscribed_user[0].email} from tier ${subscribed_user[0].tier} to tier ${tierValue}`);

        } catch (error) {
            console.error('Error in onSubscriptionUpdated:', error);
        }
    },
    onSubscriptionRevoked: async (payload) => {
        try {
            if (!payload.data.customer?.externalId) {
                console.error('No external customer ID found in subscription revoked payload');
                return;
            }

            const revokedUser = await db
                .select()
                .from(users)
                .where(eq(users.id, payload.data.customer.externalId))
                .limit(1);

            if (!revokedUser[0]) {
                console.error(`No user found with external ID: ${payload.data.customer.externalId}`);
                return;
            }

            // Revoke tier - user loses paid features
            await db
                .update(users)
                .set({ tier: null })
                .where(eq(users.id, payload.data.customer.externalId));

            // Update local subscription record
            await db.update(subscriptions).set({
                status: "revoked",
                updatedAt: new Date(),
            }).where(eq(subscriptions.polarSubscriptionId, payload.data.id));

            console.log(`Subscription revoked for user ${revokedUser[0].email} - tier set to null`);

        } catch (error) {
            console.error('Error in onSubscriptionRevoked:', error);
        }
    },
    onSubscriptionCanceled: async (payload) => {
        try {
            if (!payload.data.customer?.externalId) {
                console.error('No external customer ID found in subscription canceled payload');
                return;
            }

            const canceledUser = await db
                .select()
                .from(users)
                .where(eq(users.id, payload.data.customer.externalId))
                .limit(1);

            if (!canceledUser[0]) {
                console.error(`No user found with external ID: ${payload.data.customer.externalId}`);
                return;
            }

            // Log cancellation - user still has access until period end (revoked event handles actual removal)
            await db.update(subscriptions).set({
                status: "canceled",
                cancelAtPeriodEnd: true,
                canceledAt: new Date(),
                updatedAt: new Date(),
            }).where(eq(subscriptions.polarSubscriptionId, payload.data.id));

            console.log(`Subscription canceled for user ${canceledUser[0].email} - access continues until period end`);

        } catch (error) {
            console.error('Error in onSubscriptionCanceled:', error);
        }
    },
    onSubscriptionActive: async (payload) => {
        try {
            if (!payload.data.customer?.externalId) {
                console.error('No external customer ID found in subscription active payload');
                return;
            }

            // Fetch plans to determine tier
            const plans = await polar.products.list({ isArchived: false });

            const activeUser = await db
                .select()
                .from(users)
                .where(eq(users.id, payload.data.customer.externalId))
                .limit(1);

            if (!activeUser[0]) {
                console.error(`No user found with external ID: ${payload.data.customer.externalId}`);
                return;
            }

            if (!payload.data.productId) {
                console.error('No product ID found in subscription active payload');
                return;
            }

            const subscribedPlan = plans.result.items.find(
                (plan) => plan.id === payload.data.productId
            );

            if (!subscribedPlan?.metadata?.tier) {
                console.error(`No tier metadata found for product: ${payload.data.productId}`);
                return;
            }

            const tierValue = typeof subscribedPlan.metadata.tier === 'string'
                ? subscribedPlan.metadata.tier
                : String(subscribedPlan.metadata.tier);

            // Ensure user has the correct tier (handles edge cases where created/updated events were missed)
            const updateData: { tier: string; polarCustomerId?: string } = { tier: tierValue };
            if (!activeUser[0].polarCustomerId && payload.data.customer?.id) {
                updateData.polarCustomerId = payload.data.customer.id;
            }

            await db
                .update(users)
                .set(updateData)
                .where(eq(users.id, payload.data.customer.externalId));

            console.log(`Subscription active for user ${activeUser[0].email} - tier set to ${tierValue}`);

        } catch (error) {
            console.error('Error in onSubscriptionActive:', error);
        }
    },
    onSubscriptionUncanceled: async (payload) => {
        try {
            if (!payload.data.customer?.externalId) {
                console.error('No external customer ID found in subscription uncanceled payload');
                return;
            }

            const uncanceledUser = await db
                .select()
                .from(users)
                .where(eq(users.id, payload.data.customer.externalId))
                .limit(1);

            if (!uncanceledUser[0]) {
                console.error(`No user found with external ID: ${payload.data.customer.externalId}`);
                return;
            }

            // User reversed their cancellation
            await db.update(subscriptions).set({
                status: "active",
                cancelAtPeriodEnd: false,
                canceledAt: null,
                updatedAt: new Date(),
            }).where(eq(subscriptions.polarSubscriptionId, payload.data.id));

            console.log(`Subscription uncanceled for user ${uncanceledUser[0].email} - cancellation reversed`);

        } catch (error) {
            console.error('Error in onSubscriptionUncanceled:', error);
        }
    },
    onOrderRefunded: async (payload) => {
        try {
            const orderData = payload.data as { customer?: { externalId?: string }; subscription_id?: string };

            if (!orderData.customer?.externalId) {
                console.error('No external customer ID found in order refunded payload');
                return;
            }

            const refundedUser = await db
                .select()
                .from(users)
                .where(eq(users.id, orderData.customer.externalId))
                .limit(1);

            if (!refundedUser[0]) {
                console.error(`No user found with external ID: ${orderData.customer.externalId}`);
                return;
            }

            // Update order status if it exists locally
            const orderPayload = payload.data as { id?: string; customer?: { externalId?: string }; subscription_id?: string };
            if (orderPayload.id) {
                await db.update(orders).set({
                    status: "refunded",
                }).where(eq(orders.polarOrderId, orderPayload.id));
            }

            console.warn(`Order refunded for user ${refundedUser[0].email} - manual review may be needed`);

        } catch (error) {
            console.error('Error in onOrderRefunded:', error);
        }
    },
    onCustomerDeleted: async (customer) => {
        try {
            if (!customer.data.id) {
                console.error('No customer ID found in customer deleted payload');
                return;
            }

            // Find user by polar customer ID and clear the reference
            const existingUser = await db
                .select()
                .from(users)
                .where(eq(users.polarCustomerId, customer.data.id))
                .limit(1);

            if (!existingUser[0]) {
                console.error(`No user found with polar customer ID: ${customer.data.id}`);
                return;
            }

            await db
                .update(users)
                .set({ polarCustomerId: null })
                .where(eq(users.polarCustomerId, customer.data.id));

            console.log(`Cleared polar customer ID for user ${existingUser[0].email} after customer deletion`);

        } catch (error) {
            console.error('Error in onCustomerDeleted:', error);
        }
    }
});