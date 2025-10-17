ALTER TABLE "data-crispy_source_column" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP TABLE "data-crispy_source_column" CASCADE;--> statement-breakpoint
ALTER TABLE "data-crispy_source" DROP CONSTRAINT "data-crispy_source_connectionId_data-crispy_connection_id_fk";
--> statement-breakpoint
ALTER TABLE "data-crispy_source_table" DROP COLUMN "fullTableName";--> statement-breakpoint
ALTER TABLE "data-crispy_source" DROP COLUMN "connectionId";--> statement-breakpoint
ALTER TABLE "data-crispy_source" DROP COLUMN "sourceType";--> statement-breakpoint
ALTER TABLE "data-crispy_source" DROP COLUMN "bigquerySchemaName";--> statement-breakpoint
ALTER TABLE "data-crispy_source" DROP COLUMN "displayName";