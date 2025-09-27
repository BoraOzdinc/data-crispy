CREATE TABLE "data-crispy_connection" (
	"id" varchar(255) PRIMARY KEY NOT NULL,
	"userId" varchar(255) NOT NULL,
	"fivetranConnectionId" varchar(255) NOT NULL,
	"serviceName" varchar(255) NOT NULL,
	"schemaName" varchar(255) NOT NULL,
	"syncStatus" varchar(50) NOT NULL
);
--> statement-breakpoint
DROP TABLE "data-crispy_post" CASCADE;--> statement-breakpoint
ALTER TABLE "data-crispy_connection" ADD CONSTRAINT "data-crispy_connection_userId_data-crispy_user_id_fk" FOREIGN KEY ("userId") REFERENCES "public"."data-crispy_user"("id") ON DELETE no action ON UPDATE no action;