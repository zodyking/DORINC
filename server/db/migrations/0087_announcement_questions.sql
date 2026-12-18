ALTER TABLE "announcements" ADD COLUMN IF NOT EXISTS "questions" jsonb DEFAULT '[]'::jsonb NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "announcement_responses" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "announcement_id" uuid NOT NULL,
  "user_id" uuid NOT NULL,
  "question_id" text NOT NULL,
  "answer" jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "announcement_responses" ADD CONSTRAINT "announcement_responses_announcement_id_announcements_id_fk"
    FOREIGN KEY ("announcement_id") REFERENCES "public"."announcements"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
  ALTER TABLE "announcement_responses" ADD CONSTRAINT "announcement_responses_user_id_users_id_fk"
    FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "announcement_responses_unique_idx" ON "announcement_responses" USING btree ("announcement_id","user_id","question_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "announcement_responses_announcement_idx" ON "announcement_responses" USING btree ("announcement_id");
