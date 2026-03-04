import { authRouter } from "~/server/api/routers/auth";
import { chatRouter } from "~/server/api/routers/chat";
import { chatHistoryRouter } from "~/server/api/routers/chat-history";
import { connectionsRouter } from "~/server/api/routers/connections";
import { subscriptionRouter } from "~/server/api/routers/subscription";
import { webhooksRouter } from "~/server/api/routers/webhooks";
import { createCallerFactory, createTRPCRouter } from "~/server/api/trpc";

/**
 * This is the primary router for your server.
 *
 * All routers added in /api/routers should be manually added here.
 */
export const appRouter = createTRPCRouter({
  auth: authRouter,
  chat: chatRouter,
  chatHistory: chatHistoryRouter,
  connections: connectionsRouter,
  subscription: subscriptionRouter,
  webhooks: webhooksRouter,
});

// export type definition of API
export type AppRouter = typeof appRouter;

/**
 * Create a server-side caller for the tRPC API.
 * @example
 * const trpc = createCaller(createContext);
 * const res = await trpc.post.all();
 *       ^? Post[]
 */
export const createCaller = createCallerFactory(appRouter);
