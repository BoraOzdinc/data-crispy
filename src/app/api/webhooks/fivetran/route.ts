import { type NextRequest, NextResponse } from "next/server";
import { createCaller } from "~/server/api/root";
import { createTRPCContext } from "~/server/api/trpc";

export async function POST(request: NextRequest) {
    const startTime = Date.now();
    
    try {
        console.log("Webhook received, parsing payload...");

        let payload: unknown;
        let rawBody: string;
        try {
            rawBody = await request.text();
            payload = JSON.parse(rawBody);
            console.log("Raw payload received:", JSON.stringify(payload, null, 2));
        } catch (parseError) {
            console.error("Failed to parse JSON payload:", parseError);
            return NextResponse.json(
                { error: "Invalid JSON payload" },
                { status: 400 }
            );
        }

        // Ensure payload is not null/undefined
        if (payload === null || payload === undefined) {
            console.error("Payload is null or undefined");
            return NextResponse.json(
                { error: "Payload cannot be null or undefined" },
                { status: 400 }
            );
        }

        // Create TRPC context for the webhook call
        const ctx = await createTRPCContext({ headers: request.headers });

        // Create TRPC caller
        const caller = createCaller(ctx);

        console.log("Calling tRPC procedure with payload...");

        // Call the webhooks.fivetran procedure
        // Cast payload to the expected type for tRPC
        const result = await caller.webhooks.fivetran(payload as Record<string, unknown>);

        const executionTime = Date.now() - startTime;
        console.log(`tRPC procedure completed successfully in ${executionTime}ms`);
        
        return NextResponse.json(result, { status: 200 });
    } catch (error) {
        const executionTime = Date.now() - startTime;
        console.error(`Error processing Fivetran webhook after ${executionTime}ms:`, error);

        // Return appropriate error status
        if (error instanceof Error && error.message.includes("Connection not found")) {
            return NextResponse.json(
                { error: "Connection not found" },
                { status: 404 }
            );
        }

        // Check for timeout or other Vercel-specific errors
        if (error instanceof Error && error.message.includes("timeout")) {
            console.error("Webhook timeout detected");
            return NextResponse.json(
                { error: "Request timeout" },
                { status: 408 }
            );
        }

        return NextResponse.json(
            { error: "Internal server error" },
            { status: 500 }
        );
    }
}

// Handle GET requests (for webhook verification)
export async function GET() {
    try {
        // Create TRPC context for the health check
        const ctx = await createTRPCContext({ headers: new Headers() });

        // Create TRPC caller
        const caller = createCaller(ctx);

        // Call the webhooks.health procedure
        const result = await caller.webhooks.health();

        return NextResponse.json(result, { status: 200 });
    } catch (error) {
        console.error("Error in webhook health check:", error);
        return NextResponse.json(
            { error: "Internal server error" },
            { status: 500 }
        );
    }
}