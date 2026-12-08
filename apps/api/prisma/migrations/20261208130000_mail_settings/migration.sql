-- HU-CFG-05: per-company e-mail configuration (SMTP or Resend). Secrets are stored encrypted.
CREATE TYPE "MailProvider" AS ENUM ('SMTP', 'RESEND');
CREATE TYPE "MailResult" AS ENUM ('OK', 'FAILED');

CREATE TABLE "mail_settings" (
    "company_id" UUID NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "provider" "MailProvider" NOT NULL,
    "from_name" TEXT NOT NULL,
    "from_email" TEXT NOT NULL,
    "reply_to" TEXT,
    "smtp_host" TEXT,
    "smtp_port" INTEGER,
    "smtp_secure" BOOLEAN NOT NULL DEFAULT false,
    "smtp_user" TEXT,
    "smtp_password_encrypted" TEXT,
    "api_key_encrypted" TEXT,
    "last_test_at" TIMESTAMPTZ(3),
    "last_test_status" "MailResult",
    "last_test_error" TEXT,
    "last_test_to" TEXT,
    "last_delivery_at" TIMESTAMPTZ(3),
    "last_delivery_status" "MailResult",
    "last_delivery_error" TEXT,
    "updated_by_id" UUID,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "mail_settings_pkey" PRIMARY KEY ("company_id")
);

ALTER TABLE "mail_settings" ADD CONSTRAINT "mail_settings_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
