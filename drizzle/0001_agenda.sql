CREATE TABLE "funnel_records" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"label" text NOT NULL,
	"from_day" date NOT NULL,
	"to_day" date NOT NULL,
	"estimate" boolean DEFAULT false NOT NULL,
	"applied" integer,
	"hr" integer,
	"tech" integer,
	"passed" integer,
	"offers" integer,
	"source" text NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "interviews" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"application_id" uuid NOT NULL,
	"day" date NOT NULL,
	"starts_at" timestamp (3) with time zone,
	"ends_at" timestamp (3) with time zone,
	"time_zone" text NOT NULL,
	"stage" text NOT NULL,
	"result" text,
	"issues" text DEFAULT '' NOT NULL,
	"reason" text DEFAULT '' NOT NULL,
	"next" text DEFAULT '' NOT NULL,
	"external_ref" text,
	"revision" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "settings" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"time_zone" text NOT NULL,
	"follow_up_days" integer NOT NULL,
	"goal_applied_to_hr" real NOT NULL,
	"goal_hr_to_tech" real NOT NULL,
	"goal_tech_passed" real NOT NULL,
	"daily_limits" jsonb NOT NULL,
	"weekday_total" integer,
	"weekend_total" integer,
	"revision" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tasks" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"application_id" uuid,
	"company" text,
	"kind" text NOT NULL,
	"ask" text NOT NULL,
	"todo" text DEFAULT '' NOT NULL,
	"status" text NOT NULL,
	"received_on" date,
	"due_on" date,
	"link" text,
	"external_ref" text,
	"revision" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "application_events" ADD COLUMN "cause" text;--> statement-breakpoint
ALTER TABLE "applications" ADD COLUMN "activity_at" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "interviews" ADD CONSTRAINT "interviews_application_id_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "public"."applications"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_application_id_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "public"."applications"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "funnel_records_user_range_key" ON "funnel_records" USING btree ("user_id","from_day","to_day");--> statement-breakpoint
CREATE INDEX "interviews_user_day_idx" ON "interviews" USING btree ("user_id","day");--> statement-breakpoint
CREATE INDEX "interviews_application_idx" ON "interviews" USING btree ("application_id");--> statement-breakpoint
CREATE UNIQUE INDEX "interviews_user_external_ref_key" ON "interviews" USING btree ("user_id","external_ref") WHERE "interviews"."external_ref" is not null;--> statement-breakpoint
CREATE INDEX "tasks_user_status_idx" ON "tasks" USING btree ("user_id","status");--> statement-breakpoint
CREATE INDEX "tasks_application_idx" ON "tasks" USING btree ("application_id");--> statement-breakpoint
CREATE UNIQUE INDEX "tasks_user_external_ref_key" ON "tasks" USING btree ("user_id","external_ref") WHERE "tasks"."external_ref" is not null;