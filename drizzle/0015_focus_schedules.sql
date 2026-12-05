CREATE TABLE "schedules" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"focus" jsonb,
	"delivery" jsonb,
	"revision" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "cron_digests" ADD COLUMN "due_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "schedules" ADD CONSTRAINT "schedules_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "digest_user_slot" ON "cron_digests" USING btree ("user_id","due_at");