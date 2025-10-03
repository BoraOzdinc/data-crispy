import { NextResponse } from 'next/server';

// Simple in-memory rate limit tracker (in production, use Redis or similar)
const rateLimitTracker = {
    requests: 0,
    resetTime: Date.now() + 60000,
    maxRequests: 15
};

export async function GET() {
    const now = Date.now();

    // Reset counter if minute has passed
    if (now > rateLimitTracker.resetTime) {
        rateLimitTracker.requests = 0;
        rateLimitTracker.resetTime = now + 60000;
    }

    const remaining = Math.max(0, rateLimitTracker.maxRequests - rateLimitTracker.requests);
    const resetInSeconds = Math.ceil((rateLimitTracker.resetTime - now) / 1000);

    return NextResponse.json({
        status: 'ok',
        rateLimit: {
            requests: rateLimitTracker.requests,
            maxRequests: rateLimitTracker.maxRequests,
            remaining,
            resetInSeconds,
            isLimited: remaining === 0
        },
        message: remaining === 0
            ? `Rate limit reached. Please wait ${resetInSeconds} seconds before making another request.`
            : `${remaining} requests remaining in the current minute.`
    });
}