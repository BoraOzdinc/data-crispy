CREATE TABLE "data-crispy_chat" (
	"id" varchar(255) PRIMARY KEY NOT NULL,
	"userId" varchar(255) NOT NULL,
	"title" varchar(500),
	"createdAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE TABLE "data-crispy_message" (
	"id" varchar(255) PRIMARY KEY NOT NULL,
	"chatId" varchar(255) NOT NULL,
	"role" varchar(50) NOT NULL,
	"content" text NOT NULL,
	"streamdown" text,
	"data" jsonb,
	"query" text,
	"sourceResults" jsonb,
	"createdAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
ALTER TABLE "data-crispy_chat" ADD CONSTRAINT "data-crispy_chat_userId_data-crispy_user_id_fk" FOREIGN KEY ("userId") REFERENCES "public"."data-crispy_user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data-crispy_message" ADD CONSTRAINT "data-crispy_message_chatId_data-crispy_chat_id_fk" FOREIGN KEY ("chatId") REFERENCES "public"."data-crispy_chat"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "chat_user_id_idx" ON "data-crispy_chat" USING btree ("userId");--> statement-breakpoint
CREATE INDEX "message_chat_id_idx" ON "data-crispy_message" USING btree ("chatId");