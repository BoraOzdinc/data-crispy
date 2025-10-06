import { z } from "zod";
import {
    createTRPCRouter,
    publicProcedure
} from "~/server/api/trpc";

const FivetranWebhookPayloadSchema = z.object({}).passthrough().refine(
    (data) => {
        return typeof data === 'object' && data !== null && 'event' in data && typeof data.event === 'string';
    },
    {
        message: "Payload must be an object with an 'event' string field"
    }
);

export const webhooksRouter = createTRPCRouter({
    // Health check endpoint
    health: publicProcedure
        .query(() => {
            return {
                message: "Fivetran webhook endpoint is active",
                timestamp: new Date().toISOString(),
            };
        }),
});