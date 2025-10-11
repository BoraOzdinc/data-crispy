// checkout/route.ts
import { Checkout } from "@polar-sh/nextjs";

export const GET = Checkout({
    accessToken: process.env.POLAR_ACCESS_TOKEN,
    successUrl: process.env.SUCCESS_URL ?? "/success?checkout_id={CHECKOUT_ID}",
    server: process.env.POLAR_ENV as 'production' | 'sandbox',
    theme: "light", // Enforces the theme - System-preferred theme will be set if left omitted
});