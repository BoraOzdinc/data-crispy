// portal/route.ts
import { CustomerPortal } from "@polar-sh/nextjs";
import { eq } from "drizzle-orm";

import { auth } from "~/server/auth";
import { db } from "~/server/db";
import { users } from "~/server/db/schema";

export const GET = CustomerPortal({
    accessToken: process.env.POLAR_ACCESS_TOKEN ?? (() => { throw new Error("POLAR_ACCESS_TOKEN is not set"); })(),
    getCustomerId: async () => {
        const session = await auth();
        if (!session?.user?.id) {
            throw new Error("Unauthorized");
        }

        // Check if user is beta tier - they cannot access customer portal
        if (session.user.tier === 'beta') {
            throw new Error("Beta users cannot access the customer portal");
        }

        const user = await db
            .select({ polarCustomerId: users.polarCustomerId })
            .from(users)
            .where(eq(users.id, session.user.id))
            .limit(1);

        if (!user[0]?.polarCustomerId) {
            throw new Error("No Polar customer ID found");
        }

        return user[0].polarCustomerId;
    },
    server: process.env.POLAR_ENV as 'production' | 'sandbox',
});