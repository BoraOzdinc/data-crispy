CREATE TABLE "data-crispy_schema_summary_job" (
	"id" varchar(255) PRIMARY KEY NOT NULL,
	"sourceId" varchar(255) NOT NULL,
	"startedAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	"finishedAt" timestamp with time zone,
	"status" varchar(50) DEFAULT 'pending' NOT NULL,
	"message" text
);
--> statement-breakpoint
CREATE TABLE "data-crispy_source_column" (
	"id" varchar(255) PRIMARY KEY NOT NULL,
	"tableId" varchar(255) NOT NULL,
	"columnName" varchar(255) NOT NULL,
	"dataType" varchar(255),
	"isNullable" boolean,
	"description" text
);
--> statement-breakpoint
CREATE TABLE "data-crispy_source_table" (
	"id" varchar(255) PRIMARY KEY NOT NULL,
	"sourceId" varchar(255) NOT NULL,
	"tableName" varchar(255) NOT NULL,
	"fullTableName" varchar(512),
	"rawSchema" jsonb,
	"summary" text,
	"embedding" vector(1536),
	"tokenCount" integer,
	"updatedAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE TABLE "data-crispy_source" (
	"id" varchar(255) PRIMARY KEY NOT NULL,
	"connectionId" varchar(255) NOT NULL,
	"fivetranSourceId" varchar(255) NOT NULL,
	"sourceType" varchar(255) NOT NULL,
	"bigquerySchemaName" varchar(255) NOT NULL,
	"displayName" varchar(255),
	"lastSyncedAt" timestamp with time zone,
	"lastSummarizedAt" timestamp with time zone,
	"createdAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
ALTER TABLE "data-crispy_schema_summary_job" ADD CONSTRAINT "data-crispy_schema_summary_job_sourceId_data-crispy_source_id_fk" FOREIGN KEY ("sourceId") REFERENCES "public"."data-crispy_source"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data-crispy_source_column" ADD CONSTRAINT "data-crispy_source_column_tableId_data-crispy_source_table_id_fk" FOREIGN KEY ("tableId") REFERENCES "public"."data-crispy_source_table"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data-crispy_source_table" ADD CONSTRAINT "data-crispy_source_table_sourceId_data-crispy_source_id_fk" FOREIGN KEY ("sourceId") REFERENCES "public"."data-crispy_source"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data-crispy_source" ADD CONSTRAINT "data-crispy_source_connectionId_data-crispy_connection_id_fk" FOREIGN KEY ("connectionId") REFERENCES "public"."data-crispy_connection"("id") ON DELETE no action ON UPDATE no action;