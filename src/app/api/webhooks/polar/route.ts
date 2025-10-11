// api/webhook/polar/route.ts
import { Webhooks } from "@polar-sh/nextjs";
import { eq } from "drizzle-orm";
import { polar } from "~/lib/polar";

import { db } from "~/server/db";
import { users } from "~/server/db/schema";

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

            console.log(`Successfully created subscription for user ${subscribed_user[0].email} with tier ${tierValue}`);

        } catch (error) {
            console.error('Error in onSubscriptionCreated:', error);
            // Optionally, you could throw the error to make the webhook fail and retry
            // throw error;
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

            console.log(`Successfully updated user ${subscribed_user[0].email} from tier ${subscribed_user[0].tier} to tier ${tierValue}`);

        } catch (error) {
            console.error('Error in onSubscriptionUpdated:', error);
            // Optionally, you could throw the error to make the webhook fail and retry
            // throw error;
        }
    }
});