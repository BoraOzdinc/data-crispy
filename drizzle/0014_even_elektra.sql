CREATE TABLE "data-crispy_user_usage" (
	"id" varchar(255) PRIMARY KEY NOT NULL,
	"userId" varchar(255) NOT NULL,
	"date" date NOT NULL,
	"chatMessages" integer DEFAULT 0 NOT NULL,
	"createdAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
ALTER TABLE "data-crispy_user_usage" ADD CONSTRAINT "data-crispy_user_usage_userId_data-crispy_user_id_fk" FOREIGN KEY ("userId") REFERENCES "public"."data-crispy_user"("id") ON DELETE no action ON UPDATE no action;