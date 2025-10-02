# Chat History Implementation

## Overview

Implemented full chat history functionality with persistent storage in PostgreSQL database using Drizzle ORM. The chat route is now dynamic, supporting both new chats and loading existing chat history.

## Changes Made

### 1. Database Schema (`src/server/db/schema.ts`)

Added two new tables:

#### `chats` Table

- `id`: UUID primary key
- `userId`: Foreign key to users table
- `title`: Optional chat title (first 100 chars of first message)
- `createdAt`: Timestamp (auto-generated)
- `updatedAt`: Timestamp (auto-updated)
- Index on `userId` for efficient querying

#### `messages` Table

- `id`: UUID primary key
- `chatId`: Foreign key to chats table (CASCADE on delete)
- `role`: 'user' or 'assistant'
- `content`: Text content of the message
- `streamdown`: Formatted response content (for assistant messages)
- `data`: JSONB field storing query results
- `query`: SQL query that was executed
- `sourceResults`: JSONB field storing source information
- `createdAt`: Timestamp (auto-generated)
- Index on `chatId` for efficient querying

Relations:

- `chats` → `users` (many-to-one)
- `chats` → `messages` (one-to-many)
- `messages` → `chats` (many-to-one)

### 2. API Routes

#### POST `/api/chat` (`src/app/api/chat/route.ts`)

**Enhanced functionality:**

- Now accepts `chatId` in request body
- If `chatId` is `'new'` or undefined, creates a new chat
- If `chatId` is provided, validates ownership and uses existing chat
- Saves user message to database before processing
- Saves assistant response to database after processing
- Returns `chatId` in response for navigation

**Request Body:**

```typescript
{
  message: string;
  chatId?: string; // 'new', undefined, or existing chat ID
}
```

**Response:**

```typescript
{
  chatId: string;
  streamdown: string;
  data: Record<string, unknown>[];
  query: string;
  sourceResults: Array<{...}>;
  // ... other fields
}
```

#### GET `/api/chat/[chatId]` (`src/app/api/chat/[chatId]/route.ts`)

**New endpoint for fetching chat history:**

- Authenticates user
- Validates chat ownership
- Returns chat metadata and all messages in chronological order

**Response:**

```typescript
{
  chat: {
    id: string;
    userId: string;
    title: string | null;
    createdAt: Date;
    updatedAt: Date;
  };
  messages: Array<{
    id: string;
    chatId: string;
    role: 'user' | 'assistant';
    content: string;
    streamdown?: string;
    data?: Record<string, unknown>[];
    query?: string;
    sourceResults?: Array<{...}>;
    createdAt: Date;
  }>;
}
```

### 3. Chat Page Component (`src/app/chat/[chatId]/page.tsx`)

**New features:**

- Dynamic route parameter handling via `useParams`
- Automatic chat history loading on mount
- Loading state while fetching history
- Auto-redirect to new chat ID after first message
- Preserves chat context across sessions

**Route behavior:**

- `/chat/new` - Creates a new chat on first message
- `/chat/[chatId]` - Loads existing chat history

**User flow:**

1. User visits `/chat` → redirects to `/chat/new`
2. User sends first message → creates new chat, saves to DB
3. Response includes `chatId` → redirects to `/chat/[chatId]`
4. Subsequent messages use the same chat ID
5. User can revisit `/chat/[chatId]` to see full history

### 4. Chat Redirect Page (`src/app/chat/page.tsx`)

Simple redirect component that sends users to `/chat/new` for a new chat session.

## Database Migration

Created migration file: `drizzle/0003_clumsy_morlocks.sql`

**Migration includes:**

- CREATE TABLE for `data-crispy_chat`
- CREATE TABLE for `data-crispy_message`
- Foreign key constraints
- Indexes for performance
- CASCADE delete on messages when chat is deleted

Migration was successfully applied to the database.

## Usage Examples

### Starting a New Chat

```typescript
// User navigates to /chat or /chat/new
// Page loads with empty message history
// User sends first message
POST /api/chat
{
  "message": "What were my sales last month?"
}

// Server creates new chat, saves messages
// Response includes chatId: "abc-123"
// Page redirects to /chat/abc-123
```

### Continuing an Existing Chat

```typescript
// User navigates to /chat/abc-123
// Page loads chat history
GET /api/chat/abc-123

// Returns all previous messages
// User can continue conversation
POST /api/chat
{
  "message": "How does that compare to this month?",
  "chatId": "abc-123"
}
```

### Loading Chat History

```typescript
// On component mount with chatId
useEffect(() => {
  fetch(`/api/chat/${chatId}`)
    .then((res) => res.json())
    .then((data) => {
      // Load messages into state
      // Reconstruct AssistantResponse components
    });
}, [chatId]);
```

## Security Considerations

1. **Authentication**: All endpoints verify user session via NextAuth
2. **Authorization**: Chat ownership is validated before any operation
3. **SQL Injection**: Existing SQL validation system remains in place
4. **Cascade Deletes**: Messages are automatically deleted when chat is deleted

## Performance Optimizations

1. **Indexes**:
   - `chat_user_id_idx` for efficient user chat lookups
   - `message_chat_id_idx` for efficient message retrieval

2. **JSONB Storage**:
   - Query results and source information stored as JSONB
   - Allows flexible schema without additional tables
   - Supports efficient querying if needed

3. **Selective Loading**:
   - Only loads messages for current chat
   - Could be enhanced with pagination for very long chats

## Future Enhancements

1. **Chat List**: Add endpoint to list all user chats
2. **Chat Deletion**: Add endpoint to delete chats
3. **Chat Rename**: Allow users to rename chat titles
4. **Pagination**: Add pagination for chats with many messages
5. **Search**: Add search functionality across chat history
6. **Export**: Allow exporting chat history
7. **Sharing**: Add ability to share chat results

## Testing Checklist

- [x] Database migration created and applied
- [x] New chat creation works
- [x] Existing chat loading works
- [x] Messages persist across sessions
- [x] User authorization validated
- [x] Chat ownership validated
- [x] Auto-redirect after first message
- [x] Loading states work correctly
- [x] No compile errors
- [x] TypeScript types are correct
