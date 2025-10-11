ALTER TABLE "data-crispy_user" ADD COLUMN "tier" varchar(50) DEFAULT 'free' NOT NULL;--> statement-breakpoint
ALTER TABLE "data-crispy_user" ADD COLUMN "polarCustomerId" varchar(255);--> statement-breakpoint
ALTER TABLE "data-crispy_message" DROP COLUMN "content";--> statement-breakpoint
ALTER TABLE "data-crispy_message" DROP COLUMN "streamdown";--> statement-breakpoint
ALTER TABLE "data-crispy_message" DROP COLUMN "data";--> statement-breakpoint
ALTER TABLE "data-crispy_message" DROP COLUMN "query";--> statement-breakpoint
ALTER TABLE "data-crispy_message" DROP COLUMN "sourceResults";--> statement-breakpoint
ALTER TABLE "data-crispy_message" DROP COLUMN "contextUsed";--> statement-breakpoint
ALTER TABLE "data-crispy_message" DROP COLUMN "isContextual";