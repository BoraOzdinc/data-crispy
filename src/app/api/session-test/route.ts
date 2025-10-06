import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { auth } from "~/server/auth";

export async function GET(request: NextRequest) {
    try {
        const session = await auth();

        return NextResponse.json({
            success: true,
            session: session,
            hasSession: !!session,
            userId: session?.user?.id ?? null,
            userEmail: session?.user?.email ?? null,
            timestamp: new Date().toISOString(),
            cookies: {
                sessionToken: request.cookies.get("next-auth.session-token")?.value ? "present" : "missing",
                csrfToken: request.cookies.get("next-auth.csrf-token")?.value ? "present" : "missing",
            }
        }, { status: 200 });
    } catch (error) {
        console.error("Session test error:", error);
        return NextResponse.json({
            success: false,
            error: error instanceof Error ? error.message : "Unknown error",
            timestamp: new Date().toISOString(),
        }, { status: 500 });
    }
}