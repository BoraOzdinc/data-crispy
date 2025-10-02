# Chat History Quick Reference

## URLs

- **New Chat**: `/chat/new` or `/chat` (auto-redirects)
- **Existing Chat**: `/chat/[chatId]`

## API Endpoints

### Send Message (Next.js API Route)

```typescript
POST /api/chat
Content-Type: application/json

{
  "message": "Your question here",
  "chatId": "optional-chat-id" // omit or use 'new' for new chats
}

Response: Server-Sent Events (SSE) stream with progress updates
```

## tRPC Procedures

### Get Chat History

```typescript
// Frontend usage
const { data } = api.chatHistory.getChat.useQuery({ chatId: "chat-id" });

// Returns:
{
  chat: { id, userId, title, createdAt, updatedAt },
  messages: [{ id, role, content, streamdown, data, query, sourceResults, createdAt }]
}
```

### Get User's Chats

```typescript
// Frontend usage
const { data: chats } = api.chatHistory.getUserChats.useQuery();

// Returns array of chats with last message preview:
[
  {
    id,
    userId,
    title,
    createdAt,
    updatedAt,
    messages: [
      {
        /* last message */
      },
    ],
  },
];
```

### Create New Chat

```typescript
// Frontend usage
const createChat = api.chatHistory.createChat.useMutation();
await createChat.mutateAsync({ title: "Optional title" });

// Returns: { id, userId, title, createdAt, updatedAt }
```

### Delete Chat

```typescript
// Frontend usage
const deleteChat = api.chatHistory.deleteChat.useMutation();
await deleteChat.mutateAsync({ chatId: "chat-id" });

// Returns: { success: true }
```

### Update Chat Title

```typescript
// Frontend usage
const updateTitle = api.chatHistory.updateChatTitle.useMutation();
await updateTitle.mutateAsync({ chatId: "chat-id", title: "New title" });

// Returns: Updated chat object
```

## Database Tables

### chats

```sql
id          VARCHAR(255) PRIMARY KEY
userId      VARCHAR(255) REFERENCES users(id)
title       VARCHAR(500)
createdAt   TIMESTAMP WITH TIME ZONE
updatedAt   TIMESTAMP WITH TIME ZONE
```

### messages

```sql
id            VARCHAR(255) PRIMARY KEY
chatId        VARCHAR(255) REFERENCES chats(id) ON DELETE CASCADE
role          VARCHAR(50) -- 'user' | 'assistant'
content       TEXT
streamdown    TEXT
data          JSONB
query         TEXT
sourceResults JSONB
createdAt     TIMESTAMP WITH TIME ZONE
```

## Schema Access (Drizzle)

```typescript
import { chats, messages } from "~/server/db/schema";

// NOTE: For most operations, use the tRPC procedures above instead of direct DB access

// Query chats for a user (prefer api.chatHistory.getUserChats)
await db.query.chats.findMany({
  where: eq(chats.userId, userId),
});

// Query messages for a chat (prefer api.chatHistory.getChat)
await db.query.messages.findMany({
  where: eq(messages.chatId, chatId),
  orderBy: [desc(messages.createdAt)],
});

// Insert new chat (handled by POST /api/chat automatically)
await db
  .insert(chats)
  .values({
    userId,
    title: "Chat title",
  })
  .returning();

// Insert new message (handled by POST /api/chat automatically)
await db.insert(messages).values({
  chatId,
  role: "user",
  content: "Message text",
});
```

## Component Usage with tRPC

```typescript
import { api } from "~/trpc/react";

// Get chatId from URL params
const params = useParams<{ chatId: string }>();
const chatId = params.chatId;

// Load chat history automatically with tRPC
const { data: chatData, isLoading } = api.chatHistory.getChat.useQuery(
  { chatId },
  { enabled: !!chatId && chatId !== "new" },
);

// Update messages when data loads
useEffect(() => {
  if (chatData?.messages) {
    setMessages(/* transform chatData.messages */);
  }
}, [chatData]);

// Send message (still uses fetch for SSE streaming)
await fetch("/api/chat", {
  method: "POST",
  body: JSON.stringify({
    message: userInput,
    chatId: chatId === "new" ? undefined : chatId,
  }),
});
```

## Flow Diagram

```
User visits /chat
    ↓
Redirects to /chat/new
    ↓
User sends first message
    ↓
POST /api/chat (no chatId)
    ↓
Server creates new chat in DB (BEFORE processing)
    ↓
Server saves user message (BEFORE processing)
    ↓
Server starts SSE stream with progress
    ↓
Server processes query (async)
    ↓
Server saves assistant response
    ↓
Response includes chatId
    ↓
Page redirects to /chat/[chatId]
    ↓
Component loads history via tRPC:
    api.chatHistory.getChat.useQuery({ chatId })
    ↓
User can continue conversation
    ↓
POST /api/chat (with chatId)
    ↓
Server validates ownership
    ↓
Server updates chat timestamp
    ↓
Server saves messages to existing chat
```

## Architecture

### Next.js API Routes (Server-Side)

- `/api/chat` - POST only - Handles streaming responses with SSE
  - Creates/validates chat BEFORE processing
  - Saves user message immediately
  - Streams progress updates
  - Saves assistant response when complete

### tRPC Procedures (Type-Safe)

- `chatHistory.getChat` - Get single chat with messages
- `chatHistory.getUserChats` - Get all user's chats
- `chatHistory.createChat` - Create empty chat
- `chatHistory.deleteChat` - Delete chat and messages
- `chatHistory.updateChatTitle` - Update chat title

### Why Both?

- **Next.js API** for SSE streaming (real-time progress updates)
- **tRPC** for CRUD operations (type-safe, easy to use)
- Separation of concerns: streaming vs data fetching

## Security Notes

- All endpoints require authentication
- Chat ownership validated on every request
- CASCADE delete ensures orphaned messages are cleaned up
- JSONB fields validated before storage

## Tips

1. Always check if `chatId === 'new'` before operations
2. Use `useEffect` to load history on component mount
3. Store minimal data in messages - link to other tables if needed
4. Consider pagination for chats with 100+ messages
5. Update `chat.updatedAt` when adding new messages
