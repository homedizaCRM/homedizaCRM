CREATE TYPE "public"."facing" AS ENUM('east', 'west', 'north', 'south', 'north_east', 'north_west', 'south_east', 'south_west');--> statement-breakpoint
CREATE TYPE "public"."furnishing" AS ENUM('unfurnished', 'semi_furnished', 'furnished');--> statement-breakpoint
CREATE TYPE "public"."listing_kind" AS ENUM('primary', 'resale', 'rental');--> statement-breakpoint
CREATE TYPE "public"."media_kind" AS ENUM('photo', 'brochure', 'floor_plan', 'price_list', 'other');--> statement-breakpoint
CREATE TYPE "public"."price_basis" AS ENUM('carpet', 'super');--> statement-breakpoint
CREATE TYPE "public"."unit_status" AS ENUM('available', 'hold', 'blocked', 'booked', 'sold');--> statement-breakpoint
CREATE TABLE "price_sheets" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"name" text NOT NULL,
	"effective_from" date NOT NULL,
	"basis" "price_basis" DEFAULT 'carpet' NOT NULL,
	"base_rate_paise" bigint NOT NULL,
	"floor_rise_paise" bigint DEFAULT 0 NOT NULL,
	"floor_rise_from" integer DEFAULT 1 NOT NULL,
	"charges" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"gst_bps" integer DEFAULT 500 NOT NULL,
	"stamp_duty_bps" integer DEFAULT 490 NOT NULL,
	"activated_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "price_sheets" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "project_media" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"kind" "media_kind" NOT NULL,
	"title" text NOT NULL,
	"content_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"storage_key" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"uploaded_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "project_media" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "towers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"name" text NOT NULL,
	"total_floors" integer NOT NULL,
	"possession_date" date,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "towers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "units" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"listing_kind" "listing_kind" DEFAULT 'primary' NOT NULL,
	"project_id" uuid,
	"tower_id" uuid,
	"unit_number" text NOT NULL,
	"floor" integer,
	"bhk" integer,
	"property_type" "property_type" DEFAULT 'apartment' NOT NULL,
	"carpet_sqft" numeric(10, 2),
	"super_sqft" numeric(10, 2),
	"facing" "facing",
	"price_paise" bigint,
	"status" "unit_status" DEFAULT 'available' NOT NULL,
	"hold_until" timestamp with time zone,
	"hold_by" uuid,
	"hold_note" text,
	"society" text,
	"locality" text,
	"city" text,
	"age_years" integer,
	"parkings" integer,
	"notes" text,
	"rent_paise" bigint,
	"deposit_paise" bigint,
	"maintenance_paise" bigint,
	"furnishing" "furnishing",
	"available_from" date,
	"owner_id" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "units" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "description" text;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "address" text;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "amenities" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "price_sheets_project_idx" ON "price_sheets" USING btree ("tenant_id","project_id");--> statement-breakpoint
CREATE INDEX "project_media_project_idx" ON "project_media" USING btree ("tenant_id","project_id");--> statement-breakpoint
CREATE UNIQUE INDEX "towers_project_name_uq" ON "towers" USING btree ("tenant_id","project_id","name");--> statement-breakpoint
CREATE INDEX "units_project_idx" ON "units" USING btree ("tenant_id","project_id","status");--> statement-breakpoint
CREATE INDEX "units_tower_idx" ON "units" USING btree ("tenant_id","tower_id");--> statement-breakpoint
CREATE INDEX "units_kind_status_idx" ON "units" USING btree ("tenant_id","listing_kind","status");--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "price_sheets" AS PERMISSIVE FOR ALL TO public USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "project_media" AS PERMISSIVE FOR ALL TO public USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "towers" AS PERMISSIVE FOR ALL TO public USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "units" AS PERMISSIVE FOR ALL TO public USING (tenant_id = app_current_tenant()) WITH CHECK (tenant_id = app_current_tenant());