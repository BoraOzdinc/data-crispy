# Fivetran Webhook Setup Guide

## Overview

This webhook endpoint automatically updates connection statuses when Fivetran completes a sync operation.

## Endpoint Details

**URL:** `https://your-domain.com/api/webhooks/fivetran`
**Method:** `POST`
**Authentication:** Webhook secret (optional but recommended)

## Environment Variables

Add these to your `.env` file:

```env
# Required - Your Fivetran API credentials
FIVETRAN_API_KEY=your_api_key_here
FIVETRAN_API_SECRET=your_api_secret_here

# Optional but recommended - Webhook secret for security
FIVETRAN_WEBHOOK_SECRET=your_webhook_secret_here
```

## Webhook Payload

Fivetran sends this payload when a sync completes:

```json
{
  "event": "sync_end",
  "created": "2021-08-18T11:38:34.386Z",
  "connector_type": "asana",
  "connector_id": "mystified_presiding",
  "connector_name": "mystified_presiding",
  "sync_id": "mystified_presiding",
  "destination_group_id": "deck_enjoy",
  "secret": "your_webhook_secret",
  "data": {
    "status": "SUCCESSFUL"
  }
}
```

## Setting Up in Fivetran

### 1. Get Your Webhook URL

Your webhook URL will be:

- **Local Development:** `http://localhost:3000/api/webhooks/fivetran`
- **Production:** `https://your-domain.com/api/webhooks/fivetran`

### 2. Configure in Fivetran Dashboard

1. Go to your Fivetran dashboard
2. Navigate to **Account Settings** → **Webhooks**
3. Click **+ Create Webhook**
4. Configure:
   - **URL:** Your webhook endpoint URL
   - **Events:** Select `sync_end`
   - **Secret:** Enter your webhook secret (must match `FIVETRAN_WEBHOOK_SECRET`)
   - **Group:** Select the destination group(s) to monitor

### 3. Test the Webhook

1. Trigger a sync in Fivetran
2. Check your application logs for:
   ```
   Processing sync_end event for connector: [connector_id]
   Sync status: SUCCESSFUL
   Successfully updated connection status for: [connector_id]
   ```

## What the Webhook Does

When a sync completes:

1. **Receives Event:** Listens for `sync_end` events from Fivetran
2. **Validates Secret:** Verifies the webhook secret (if configured)
3. **Responds Immediately:** Returns HTTP 200 within milliseconds (Fivetran requires response within 10 seconds)
4. **Background Processing:** Asynchronously processes the webhook:
   - **Finds Connection:** Looks up the connection in your database by connector ID
   - **Fetches Latest Status:** Calls Fivetran API to get current connection status
   - **Updates Database:** Updates these fields in your database:
     - `setupState`
     - `syncState`
     - `updateState`
     - `schemaStatus`
     - `succeededAt`

### Important: Timeout Handling

Fivetran webhooks have a **10-second timeout**. If your endpoint doesn't respond with HTTP 200 within 10 seconds, Fivetran considers the webhook failed and will retry.

Our implementation handles this by:

- ✅ Immediately returning 200 OK (within milliseconds)
- ✅ Processing all database and API operations in the background
- ✅ Preventing timeout issues even under heavy load

## Security Best Practices

### 1. Use Webhook Secret

Always set `FIVETRAN_WEBHOOK_SECRET` in production to prevent unauthorized webhook calls.

### 2. HTTPS Only

In production, always use HTTPS for your webhook endpoint.

### 3. IP Whitelist (Optional)

Consider restricting webhook endpoint access to Fivetran's IP addresses.

## Testing Locally

### Using ngrok for Local Testing

1. Start your development server:

   ```bash
   pnpm dev
   ```

2. Start ngrok:

   ```bash
   ngrok http 3000
   ```

3. Use the ngrok URL in Fivetran:
   ```
   https://your-ngrok-url.ngrok.io/api/webhooks/fivetran
   ```

### Manual Testing

Test the endpoint with curl:

```bash
curl -X POST http://localhost:3000/api/webhooks/fivetran \
  -H "Content-Type: application/json" \
  -d '{
    "event": "sync_end",
    "created": "2021-08-18T11:38:34.386Z",
    "connector_type": "google_analytics_4",
    "connector_id": "your_connector_id",
    "connector_name": "test_connector",
    "sync_id": "sync_123",
    "destination_group_id": "group_123",
    "secret": "your_webhook_secret",
    "data": {
      "status": "SUCCESSFUL"
    }
  }'
```

**Expected Response (immediate):**

```json
{
  "message": "Webhook received and processing in background",
  "connector_id": "your_connector_id"
}
```

**Note:** The response is immediate. Check your application logs to see the background processing complete.

## Troubleshooting

### Webhook Not Receiving Events

1. **Check Fivetran Configuration:**
   - Verify webhook URL is correct
   - Ensure `sync_end` event is selected
   - Check that webhook is enabled

2. **Check Logs:**
   - Look for webhook processing messages in your app logs
   - Check for any error messages

3. **Verify Network Access:**
   - Ensure your webhook endpoint is publicly accessible
   - Check firewall rules if applicable

### 401 Unauthorized Error

- Webhook secret mismatch
- Check `FIVETRAN_WEBHOOK_SECRET` matches the secret in Fivetran dashboard

### 404 Connection Not Found

- Connector ID in webhook doesn't match any connection in your database
- Verify the connection was created in your app first

### 500 Internal Server Error

- Check application logs for detailed error message
- Verify Fivetran API credentials are correct
- Ensure database connection is working

## Monitoring

Monitor these metrics for webhook health:

1. **Success Rate:** Percentage of successfully processed webhooks
2. **Response Time:** How quickly webhooks are processed
3. **Error Rate:** Number of failed webhook calls
4. **Status Updates:** Verify database is being updated correctly

## Benefits of Using Webhooks

1. **Real-time Updates:** Connection status updates immediately after sync
2. **No Polling:** Don't need to constantly check Fivetran API
3. **Reduced API Calls:** Only fetch status when needed
4. **Better UX:** Users see up-to-date status without manual refresh
5. **Automatic:** No user action required

## Alternative: Polling (Not Recommended)

If webhooks aren't an option, you can poll the Fivetran API periodically:

```typescript
// This is less efficient than webhooks
setInterval(async () => {
  // Fetch and update all connection statuses
}, 60000); // Every minute
```

Webhooks are preferred because they:

- Are instant (no delay)
- Use fewer API calls
- Scale better with many connections
