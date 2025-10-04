ALTER TABLE "data-crispy_message" ADD COLUMN "contextUsed" jsonb;--> statement-breakpoint
ALTER TABLE "data-crispy_message" ADD COLUMN "isContextual" boolean DEFAULT false;