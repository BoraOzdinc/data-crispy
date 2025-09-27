import { z } from "zod";
import { createTRPCRouter, protectedProcedure } from "~/server/api/trpc";

export const postRouter = createTRPCRouter({
    getLatest: protectedProcedure.query(() => {
        // Return a dummy post for now
        return { name: "Sample Post" };
    }),

    create: protectedProcedure
        .input(z.object({ name: z.string().min(1) }))
        .mutation(async ({ input }) => {
            // Dummy implementation
            console.log("Creating post:", input.name);
            return { id: "1", name: input.name };
        }),
});