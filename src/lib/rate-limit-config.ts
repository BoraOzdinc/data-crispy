// Rate limiting configuration
export const RATE_LIMIT_CONFIG = {
    // API request limits
    MAX_REQUESTS_PER_MINUTE: 15,
    DELAY_BETWEEN_REQUESTS: 2000, // 2 seconds

    // Cache settings
    SQL_CACHE_TTL: 30 * 60 * 1000, // 30 minutes
    SCHEMA_CACHE_TTL: 5 * 60 * 1000, // 5 minutes

    // Model settings
    PRIMARY_MODEL_MAX_RETRIES: 2,
    FALLBACK_MODEL_MAX_RETRIES: 1,
    PRIMARY_MODEL_MAX_TOKENS: 6144,
    FALLBACK_MODEL_MAX_TOKENS: 4096,

    // Fallback messages
    RATE_LIMIT_MESSAGE: 'Service temporarily unavailable due to high demand. Please try again in a few minutes.',
    NO_DATA_MESSAGE: 'No suitable data found for your query.',

    // Feature flags
    ENABLE_HEURISTIC_SOURCE_SELECTION: true,
    ENABLE_SQL_CACHING: true,
    ENABLE_REQUEST_QUEUE: true,
} as const;

// Helper function to check if we should use AI for source selection
export function shouldUseAIForSourceSelection(question: string): boolean {
    if (!RATE_LIMIT_CONFIG.ENABLE_HEURISTIC_SOURCE_SELECTION) {
        return true;
    }

    const questionLower = question.toLowerCase();

    // Complex questions that benefit from AI
    const complexIndicators = [
        'compare', 'analyze', 'correlation', 'trend', 'forecast',
        'performance', 'optimization', 'efficiency', 'conversion'
    ];

    return complexIndicators.some(indicator => questionLower.includes(indicator));
}

// Helper function to determine model preference
export function shouldUseComplexModel(schemas: unknown[], question: string): boolean {
    const questionLower = question.toLowerCase();

    // Use complex model for sophisticated queries or many tables
    const complexIndicators = [
        'join', 'aggregate', 'group by', 'window function',
        'complex', 'advanced', 'detailed analysis'
    ];

    return schemas.length > 5 ||
        complexIndicators.some(indicator => questionLower.includes(indicator));
}