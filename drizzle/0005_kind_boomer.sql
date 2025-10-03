ALTER TABLE "data-crispy_connection" ADD COLUMN "setupState" varchar(50);--> statement-breakpoint
ALTER TABLE "data-crispy_connection" ADD COLUMN "syncState" varchar(50);--> statement-breakpoint
ALTER TABLE "data-crispy_connection" ADD COLUMN "updateState" varchar(50);--> statement-breakpoint
ALTER TABLE "data-crispy_connection" ADD COLUMN "schemaStatus" varchar(50);--> statement-breakpoint
ALTER TABLE "data-crispy_connection" ADD COLUMN "succeededAt" timestamp with time zone;