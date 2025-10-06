import { TRPCError } from "@trpc/server";
import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import { z } from "zod";

import { createTRPCRouter, publicProcedure } from "~/server/api/trpc";
import { users } from "~/server/db/schema";

export const authRouter = createTRPCRouter({
    signup: publicProcedure
        .input(
            z.object({
                name: z.string()
                    .min(1, "Name is required")
                    .max(100, "Name must be less than 100 characters")
                    .regex(/^[a-zA-Z\s]+$/, "Name can only contain letters and spaces"),
                email: z.string()
                    .email("Invalid email address")
                    .max(255, "Email must be less than 255 characters"),
                password: z.string()
                    .min(8, "Password must be at least 8 characters")
                    .max(128, "Password must be less than 128 characters")
                    .regex(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)/, "Password must contain at least one uppercase letter, one lowercase letter, and one number"),
            })
        )
        .mutation(async ({ ctx, input }) => {
            // Check if user already exists
            const existingUser = await ctx.db
                .select()
                .from(users)
                .where(eq(users.email, input.email.toLowerCase()))
                .limit(1);

            if (existingUser.length > 0) {
                throw new TRPCError({
                    code: "CONFLICT",
                    message: "A user with this email already exists. Please try logging in or use a different email address.",
                });
            }

            // Hash password
            const hashedPassword = await bcrypt.hash(input.password, 12);

            // Create user
            const newUser = await ctx.db
                .insert(users)
                .values({
                    name: input.name.trim(),
                    email: input.email.toLowerCase(),
                    password: hashedPassword,
                })
                .returning({
                    id: users.id,
                    name: users.name,
                    email: users.email,
                });

            return {
                user: newUser[0],
                message: "Account created successfully! You can now sign in.",
            };
        }),

    checkEmail: publicProcedure
        .input(z.object({ email: z.string().email() }))
        .query(async ({ ctx, input }) => {
            const existingUser = await ctx.db
                .select({ id: users.id })
                .from(users)
                .where(eq(users.email, input.email))
                .limit(1);

            return {
                exists: existingUser.length > 0,
            };
        }),
});