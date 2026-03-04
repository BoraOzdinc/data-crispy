CREATE TABLE "data-crispy_order" (
	"id" varchar(255) PRIMARY KEY NOT NULL,
	"userId" varchar(255) NOT NULL,
	"polarOrderId" varchar(255) NOT NULL,
	"subscriptionId" varchar(255),
	"amount" integer NOT NULL,
	"currency" varchar(10) DEFAULT 'usd' NOT NULL,
	"status" varchar(50) NOT NULL,
	"productName" varchar(255),
	"billingReason" varchar(100),
	"invoiceUrl" varchar(500),
	"createdAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	CONSTRAINT "data-crispy_order_polarOrderId_unique" UNIQUE("polarOrderId")
);
--> statement-breakpoint
CREATE TABLE "data-crispy_subscription" (
	"id" varchar(255) PRIMARY KEY NOT NULL,
	"userId" varchar(255) NOT NULL,
	"polarSubscriptionId" varchar(255) NOT NULL,
	"polarProductId" varchar(255) NOT NULL,
	"status" varchar(50) NOT NULL,
	"currentPeriodStart" timestamp with time zone,
	"currentPeriodEnd" timestamp with time zone,
	"cancelAtPeriodEnd" boolean DEFAULT false NOT NULL,
	"canceledAt" timestamp with time zone,
	"productName" varchar(255),
	"priceAmount" integer,
	"priceInterval" varchar(50),
	"tier" varchar(50),
	"createdAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	CONSTRAINT "data-crispy_subscription_polarSubscriptionId_unique" UNIQUE("polarSubscriptionId")
);
--> statement-breakpoint
ALTER TABLE "data-crispy_connection" ADD COLUMN "embeddingRetryCount" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "data-crispy_message" ADD COLUMN "inputTokens" integer;--> statement-breakpoint
ALTER TABLE "data-crispy_message" ADD COLUMN "outputTokens" integer;--> statement-breakpoint
ALTER TABLE "data-crispy_message" ADD COLUMN "totalTokens" integer;--> statement-breakpoint
ALTER TABLE "data-crispy_user_usage" ADD COLUMN "totalInputTokens" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "data-crispy_user_usage" ADD COLUMN "totalOutputTokens" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "data-crispy_order" ADD CONSTRAINT "data-crispy_order_userId_data-crispy_user_id_fk" FOREIGN KEY ("userId") REFERENCES "public"."data-crispy_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data-crispy_order" ADD CONSTRAINT "data-crispy_order_subscriptionId_data-crispy_subscription_id_fk" FOREIGN KEY ("subscriptionId") REFERENCES "public"."data-crispy_subscription"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data-crispy_subscription" ADD CONSTRAINT "data-crispy_subscription_userId_data-crispy_user_id_fk" FOREIGN KEY ("userId") REFERENCES "public"."data-crispy_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "order_user_id_idx" ON "data-crispy_order" USING btree ("userId");--> statement-breakpoint
CREATE INDEX "subscription_user_id_idx" ON "data-crispy_subscription" USING btree ("userId");--> statement-breakpoint
CREATE INDEX "subscription_polar_id_idx" ON "data-crispy_subscription" USING btree ("polarSubscriptionId");--> statement-breakpoint
CREATE INDEX "chat_user_id_updated_at_idx" ON "data-crispy_chat" USING btree ("userId","updatedAt");--> statement-breakpoint
CREATE INDEX "message_chat_id_created_at_idx" ON "data-crispy_message" USING btree ("chatId","createdAt");--> statement-breakpoint
CREATE INDEX "user_usage_user_date_idx" ON "data-crispy_user_usage" USING btree ("userId","date");