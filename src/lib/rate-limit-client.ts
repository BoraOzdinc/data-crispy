// Client-side rate limit utilities
export class RateLimitHandler {
    private static instance: RateLimitHandler;
    private lastRequestTime = 0;
    private readonly MIN_REQUEST_INTERVAL = 2000; // 2 seconds

    static getInstance(): RateLimitHandler {
        if (!RateLimitHandler.instance) {
            RateLimitHandler.instance = new RateLimitHandler();
        }
        return RateLimitHandler.instance;
    }

    // Check if enough time has passed since last request
    canMakeRequest(): boolean {
        const now = Date.now();
        return now - this.lastRequestTime >= this.MIN_REQUEST_INTERVAL;
    }

    // Get time until next request can be made
    getTimeUntilNextRequest(): number {
        const now = Date.now();
        const timeSince = now - this.lastRequestTime;
        return Math.max(0, this.MIN_REQUEST_INTERVAL - timeSince);
    }

    // Record that a request was made
    recordRequest(): void {
        this.lastRequestTime = Date.now();
    }

    // Check rate limit status from server
    async checkRateLimitStatus(): Promise<{
        remaining: number;
        resetInSeconds: number;
        isLimited: boolean;
        message: string;
    }> {
        try {
            const response = await fetch('/api/rate-limit');
            const data = await response.json() as {
                rateLimit: {
                    remaining: number;
                    resetInSeconds: number;
                    isLimited: boolean;
                    message: string;
                };
            };
            return data.rateLimit;
        } catch (error) {
            console.error('Failed to check rate limit status:', error);
            return {
                remaining: 0,
                resetInSeconds: 60,
                isLimited: true,
                message: 'Unable to check rate limit status'
            };
        }
    }

    // Wait until next request can be made
    async waitForNextRequest(): Promise<void> {
        const waitTime = this.getTimeUntilNextRequest();
        if (waitTime > 0) {
            await new Promise(resolve => setTimeout(resolve, waitTime));
        }
    }
}

// Hook for React components
export function useRateLimit() {
    const handler = RateLimitHandler.getInstance();

    const makeRequest = async <T>(requestFn: () => Promise<T>): Promise<T> => {
        // Check client-side timing
        if (!handler.canMakeRequest()) {
            await handler.waitForNextRequest();
        }

        // Check server-side rate limits
        const status = await handler.checkRateLimitStatus();
        if (status.isLimited) {
            throw new Error(`Rate limited: ${status.message}`);
        }

        // Make the request
        handler.recordRequest();
        return await requestFn();
    };

    return {
        makeRequest,
        canMakeRequest: () => handler.canMakeRequest(),
        getTimeUntilNextRequest: () => handler.getTimeUntilNextRequest(),
        checkRateLimitStatus: () => handler.checkRateLimitStatus(),
    };
}