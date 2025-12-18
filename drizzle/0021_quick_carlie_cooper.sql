ALTER TABLE "data-crispy_connection" ADD COLUMN "needsEmbedding" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "data-crispy_connection" ADD COLUMN "lastEmbeddingAt" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "data-crispy_connection" ADD COLUMN "embeddingStatus" varchar(50);--> statement-breakpoint
ALTER TABLE "data-crispy_connection" ADD COLUMN "embeddingError" text;