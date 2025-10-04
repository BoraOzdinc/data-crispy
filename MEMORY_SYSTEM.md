# Conversation Memory System

This system enables the chat endpoint to remember previous conversations and answer follow-up questions without re-querying the database.

## How it Works

### 1. Context Detection

The system automatically detects when a question refers to previous insights:

```typescript
// Examples of contextual questions:
"What about mobile vs desktop breakdown?"; // refers to previous traffic data
"Show me the trend over time"; // asks for time analysis of existing data
"Break this down by category"; // requests segmentation of current data
"Can you explain these results?"; // asks for clarification
```

### 2. Memory Storage

Each message stores:

- `contextUsed`: The previous insight that was referenced
- `isContextual`: Boolean indicating if this was a follow-up question
- `data`: Raw query results for future reference
- `streamdown`: Generated insights for context

### 3. Response Generation

When a contextual question is detected:

1. **Fast Path**: Generate response using existing data (no database queries)
2. **Fallback**: If new data is needed, fall back to full pipeline

## Usage Examples

### Example 1: Traffic Analysis Follow-up

```
User: "Show me our website traffic for the last month"
AI: [Generates full analysis with charts showing 50,000 sessions, 75,000 page views]

User: "What about mobile vs desktop?"
AI: [Quickly analyzes existing data without new queries]
- Mobile: 32,000 sessions (64%)
- Desktop: 18,000 sessions (36%)
```

### Example 2: Drill-down Analysis

```
User: "Show me our top performing content"
AI: [Shows top 10 pages with view counts]

User: "Break down the top 3 by traffic source"
AI: [Analyzes existing data to show traffic sources for top 3 pages]
```

### Example 3: Trend Questions

```
User: "What are our sales numbers this quarter?"
AI: [Shows quarterly sales data]

User: "Show me the trend over time"
AI: [Creates time-series chart from existing data]
```

## Benefits

1. **Speed**: Contextual responses are 5-10x faster (no database queries)
2. **Cost**: Reduces BigQuery costs by avoiding unnecessary queries
3. **UX**: More natural conversation flow
4. **Efficiency**: Better resource utilization

## Technical Implementation

### Database Schema

```sql
ALTER TABLE "data-crispy_message" ADD COLUMN "contextUsed" jsonb;
ALTER TABLE "data-crispy_message" ADD COLUMN "isContextual" boolean DEFAULT false;
```

### Key Classes

- `ConversationMemory`: Manages conversation context and detection
- `ContextualResponseGenerator`: Generates responses from existing data
- Memory integration in main chat route

### Context Detection Patterns

The system recognizes contextual questions through:

- Reference words (this, that, these, previous)
- Follow-up patterns (what about, how about, can you)
- Drill-down requests (break down, detail, explain)
- Visual requests using existing data (chart, show, visualize)

## Configuration

```typescript
// In ConversationMemory class
private readonly MAX_CONTEXT_MESSAGES = 10;    // Keep last 10 messages
private readonly CONTEXT_WINDOW_HOURS = 24;    // 24-hour context window
```

## Response Format

Contextual responses include:

```json
{
  "chatId": "uuid",
  "streamdown": "markdown response",
  "insights": [...],
  "isContextual": true,
  "contextUsed": true
}
```

## Limitations

1. Only works with data from the most recent query result
2. Cannot combine data from multiple previous analyses
3. Context expires after 24 hours or 10 messages
4. Requires at least one previous assistant message with data

## Future Enhancements

1. **Multi-turn context**: Reference data from multiple previous queries
2. **Context persistence**: Store conversation summaries for longer retention
3. **Smart context expiry**: Dynamic context window based on relevance
4. **Cross-chat context**: Reference insights from other conversations
