CREATE TABLE IF NOT EXISTS "payments" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "customer_id" uuid,
  "amount" numeric(12, 2) NOT NULL,
  "paid_at" date NOT NULL,
  "method" text NOT NULL,
  "reference" text,
  "memo" text,
  "source" text DEFAULT 'manual' NOT NULL,
  "status" text DEFAULT 'recorded' NOT NULL,
  "external_id" text,
  "email_message_id" uuid,
  "file_id" uuid,
  "extracted" jsonb,
  "suggested_applications" jsonb,
  "created_by" uuid,
  "voided_by" uuid,
  "voided_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "payment_applications" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "payment_id" uuid NOT NULL,
  "invoice_id" uuid NOT NULL,
  "amount" numeric(12, 2) NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

DO $$ BEGIN
  ALTER TABLE "payments" ADD CONSTRAINT "payments_customer_id_customers_id_fk"
    FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "payments" ADD CONSTRAINT "payments_email_message_id_messages_id_fk"
    FOREIGN KEY ("email_message_id") REFERENCES "public"."messages"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "payments" ADD CONSTRAINT "payments_file_id_app_files_id_fk"
    FOREIGN KEY ("file_id") REFERENCES "public"."app_files"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "payments" ADD CONSTRAINT "payments_created_by_users_id_fk"
    FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "payments" ADD CONSTRAINT "payments_voided_by_users_id_fk"
    FOREIGN KEY ("voided_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "payment_applications" ADD CONSTRAINT "payment_applications_payment_id_payments_id_fk"
    FOREIGN KEY ("payment_id") REFERENCES "public"."payments"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "payment_applications" ADD CONSTRAINT "payment_applications_invoice_id_invoices_id_fk"
    FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE restrict ON UPDATE no action;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE INDEX IF NOT EXISTS "payments_customer_idx" ON "payments" USING btree ("customer_id");
CREATE INDEX IF NOT EXISTS "payments_status_idx" ON "payments" USING btree ("status", "source");
CREATE INDEX IF NOT EXISTS "payments_email_message_idx" ON "payments" USING btree ("email_message_id");
CREATE UNIQUE INDEX IF NOT EXISTS "payments_external_id_idx" ON "payments" USING btree ("external_id");
CREATE UNIQUE INDEX IF NOT EXISTS "payment_applications_unique" ON "payment_applications" USING btree ("payment_id", "invoice_id");
CREATE INDEX IF NOT EXISTS "payment_applications_invoice_idx" ON "payment_applications" USING btree ("invoice_id");
