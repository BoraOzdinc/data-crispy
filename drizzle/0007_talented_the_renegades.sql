CREATE TABLE "data-crispy_connector_type_icon" (
	"id" varchar(255) PRIMARY KEY NOT NULL,
	"connectorTypeId" varchar(255) NOT NULL,
	"iconUrl" varchar(500),
	"order" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "data-crispy_connector_type_supported_feature" (
	"id" varchar(255) PRIMARY KEY NOT NULL,
	"connectorTypeId" varchar(255) NOT NULL,
	"featureId" varchar(100) NOT NULL,
	"notes" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "data-crispy_connector_type" (
	"id" varchar(255) PRIMARY KEY NOT NULL,
	"name" varchar(255) NOT NULL,
	"type" varchar(100) NOT NULL,
	"description" text,
	"iconUrl" varchar(500) NOT NULL,
	"linkToDocs" varchar(500) NOT NULL,
	"connectorClass" varchar(50) NOT NULL,
	"linkToErd" varchar(500),
	"serviceStatus" varchar(50) NOT NULL,
	"serviceStatusUpdatedAt" timestamp with time zone NOT NULL,
	"createdAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
ALTER TABLE "data-crispy_connector_type_icon" ADD CONSTRAINT "data-crispy_connector_type_icon_connectorTypeId_data-crispy_connector_type_id_fk" FOREIGN KEY ("connectorTypeId") REFERENCES "public"."data-crispy_connector_type"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data-crispy_connector_type_supported_feature" ADD CONSTRAINT "data-crispy_connector_type_supported_feature_connectorTypeId_data-crispy_connector_type_id_fk" FOREIGN KEY ("connectorTypeId") REFERENCES "public"."data-crispy_connector_type"("id") ON DELETE cascade ON UPDATE no action;