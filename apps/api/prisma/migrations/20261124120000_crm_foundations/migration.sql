-- CreateEnum
CREATE TYPE "OpportunityStage" AS ENUM ('PROSPECT', 'QUOTED', 'NEGOTIATION', 'WON', 'LOST');

-- CreateEnum
CREATE TYPE "OpportunityLostReason" AS ENUM ('PRICE', 'DELIVERY_TIME', 'OTHER_BRAND', 'OTHER');

-- CreateEnum
CREATE TYPE "CrmActivityType" AS ENUM ('CALL', 'VISIT', 'WHATSAPP', 'EMAIL');

-- CreateEnum
CREATE TYPE "SegmentStatus" AS ENUM ('DRAFT', 'ACTIVE');

-- AlterTable
ALTER TABLE "customers" ADD COLUMN     "address" TEXT,
ADD COLUMN     "assigned_user_id" UUID,
ADD COLUMN     "city" TEXT,
ADD COLUMN     "code" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "credit_changed_at" TIMESTAMPTZ(3),
ADD COLUMN     "credit_changed_by_id" UUID,
ADD COLUMN     "credit_term_days" INTEGER,
ADD COLUMN     "credit_until" DATE,
ADD COLUMN     "sector_id" UUID;

-- CreateTable
CREATE TABLE "customer_sectors" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "status" "RecordStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "customer_sectors_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_contacts" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "role" TEXT,
    "phone" TEXT,
    "whatsapp" TEXT,
    "email" TEXT,
    "note" TEXT,
    "is_primary" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "customer_contacts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_documents" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "file_key" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "uploaded_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "customer_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "opportunities" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "customer_id" UUID NOT NULL,
    "quote_id" UUID,
    "amount" DECIMAL(14,2) NOT NULL,
    "expected_close_date" DATE NOT NULL,
    "owner_id" UUID NOT NULL,
    "stage" "OpportunityStage" NOT NULL DEFAULT 'PROSPECT',
    "last_open_stage" "OpportunityStage" NOT NULL DEFAULT 'PROSPECT',
    "lost_reason" "OpportunityLostReason",
    "lost_comment" TEXT,
    "closed_at" TIMESTAMPTZ(3),
    "created_by_id" UUID NOT NULL,
    "updated_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "opportunities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crm_activities" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "type" "CrmActivityType" NOT NULL,
    "customer_id" UUID NOT NULL,
    "contact_id" UUID,
    "opportunity_id" UUID,
    "owner_id" UUID NOT NULL,
    "scheduled_at" TIMESTAMPTZ(3) NOT NULL,
    "completed_at" TIMESTAMPTZ(3),
    "note" TEXT,
    "result" TEXT,
    "previous_activity_id" UUID,
    "reminder_sent_at" TIMESTAMPTZ(3),
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "crm_activities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_segments" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "rules" JSONB NOT NULL DEFAULT '{}',
    "status" "SegmentStatus" NOT NULL DEFAULT 'DRAFT',
    "owner_id" UUID NOT NULL,
    "created_by_id" UUID NOT NULL,
    "updated_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "customer_segments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "customer_sectors_company_id_name_key" ON "customer_sectors"("company_id", "name");

-- CreateIndex
CREATE INDEX "customer_contacts_company_id_customer_id_idx" ON "customer_contacts"("company_id", "customer_id");

-- CreateIndex
CREATE INDEX "customer_documents_company_id_customer_id_idx" ON "customer_documents"("company_id", "customer_id");

-- CreateIndex
CREATE INDEX "opportunities_company_id_stage_idx" ON "opportunities"("company_id", "stage");

-- CreateIndex
CREATE INDEX "opportunities_company_id_owner_id_idx" ON "opportunities"("company_id", "owner_id");

-- CreateIndex
CREATE INDEX "opportunities_company_id_customer_id_idx" ON "opportunities"("company_id", "customer_id");

-- CreateIndex
CREATE UNIQUE INDEX "opportunities_company_id_number_key" ON "opportunities"("company_id", "number");

-- CreateIndex
CREATE INDEX "crm_activities_company_id_owner_id_completed_at_scheduled_a_idx" ON "crm_activities"("company_id", "owner_id", "completed_at", "scheduled_at");

-- CreateIndex
CREATE INDEX "crm_activities_company_id_customer_id_idx" ON "crm_activities"("company_id", "customer_id");

-- CreateIndex
CREATE INDEX "crm_activities_company_id_opportunity_id_idx" ON "crm_activities"("company_id", "opportunity_id");

-- CreateIndex
CREATE UNIQUE INDEX "customer_segments_company_id_code_key" ON "customer_segments"("company_id", "code");

-- CreateIndex
CREATE INDEX "customers_company_id_assigned_user_id_idx" ON "customers"("company_id", "assigned_user_id");

-- CreateIndex
CREATE INDEX "customers_company_id_sector_id_idx" ON "customers"("company_id", "sector_id");

-- Backfill: every existing customer gets the next `CL-xxx` of its company, in creation order (HU-CRM-06)
UPDATE "customers" AS c
SET "code" = 'CL-' || lpad(n.rn::text, GREATEST(3, length(n.rn::text)), '0')
FROM (
    SELECT "id", row_number() OVER (PARTITION BY "company_id" ORDER BY "created_at", "id") AS rn
    FROM "customers"
) AS n
WHERE n."id" = c."id";

ALTER TABLE "customers" ALTER COLUMN "code" SET NOT NULL;
ALTER TABLE "customers" ALTER COLUMN "code" SET DEFAULT '';

-- The counter of the CUSTOMER series continues after the backfilled codes
INSERT INTO "document_sequences" ("id", "company_id", "key", "last")
SELECT gen_random_uuid(), "company_id", 'CUSTOMER', count(*)
FROM "customers"
GROUP BY "company_id"
ON CONFLICT ("company_id", "key") DO UPDATE SET "last" = EXCLUDED."last";

-- Customers that already had credit keep it, with a 30-day term the Management can change (decision #53 had no term on the customer)
UPDATE "customers" SET "credit_term_days" = 30 WHERE "credit_enabled" = true;

-- CreateIndex
CREATE UNIQUE INDEX "customers_company_id_code_key" ON "customers"("company_id", "code");

-- AddForeignKey
ALTER TABLE "customers" ADD CONSTRAINT "customers_sector_id_fkey" FOREIGN KEY ("sector_id") REFERENCES "customer_sectors"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customers" ADD CONSTRAINT "customers_assigned_user_id_fkey" FOREIGN KEY ("assigned_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_sectors" ADD CONSTRAINT "customer_sectors_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_contacts" ADD CONSTRAINT "customer_contacts_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_contacts" ADD CONSTRAINT "customer_contacts_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_documents" ADD CONSTRAINT "customer_documents_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_documents" ADD CONSTRAINT "customer_documents_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_quote_id_fkey" FOREIGN KEY ("quote_id") REFERENCES "quotes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_activities" ADD CONSTRAINT "crm_activities_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_activities" ADD CONSTRAINT "crm_activities_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_activities" ADD CONSTRAINT "crm_activities_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "customer_contacts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_activities" ADD CONSTRAINT "crm_activities_opportunity_id_fkey" FOREIGN KEY ("opportunity_id") REFERENCES "opportunities"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crm_activities" ADD CONSTRAINT "crm_activities_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_segments" ADD CONSTRAINT "customer_segments_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_segments" ADD CONSTRAINT "customer_segments_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- A customer created without a code (the POS quick-create, seeds, tests) gets the next `CL-xxx` of its company. It uses the row-locked
-- counter of `document_sequences` (series CUSTOMER), so parallel inserts take consecutive codes and a rolled-back one leaves no gap.
CREATE FUNCTION "assign_customer_code"() RETURNS trigger AS $fn$
DECLARE
    next_value bigint;
BEGIN
    IF NEW."code" IS NULL OR NEW."code" = '' THEN
        INSERT INTO "document_sequences" ("id", "company_id", "key", "last")
        VALUES (gen_random_uuid(), NEW."company_id", 'CUSTOMER', 1)
        ON CONFLICT ("company_id", "key") DO UPDATE SET "last" = "document_sequences"."last" + 1
        RETURNING "last" INTO next_value;
        NEW."code" := 'CL-' || lpad(next_value::text, GREATEST(3, length(next_value::text)), '0');
    END IF;
    RETURN NEW;
END;
$fn$ LANGUAGE plpgsql;

CREATE TRIGGER "customers_assign_code" BEFORE INSERT ON "customers" FOR EACH ROW EXECUTE FUNCTION "assign_customer_code"();

-- Credit: enabled means exactly one of the term in days (1-365) or the limit date; disabled means neither (HU-CRM-05)
ALTER TABLE "customers" ADD CONSTRAINT "customers_credit_terms_check" CHECK (
    ("credit_enabled" AND (("credit_term_days" IS NOT NULL) <> ("credit_until" IS NOT NULL)))
    OR (NOT "credit_enabled" AND "credit_term_days" IS NULL AND "credit_until" IS NULL)
);
ALTER TABLE "customers" ADD CONSTRAINT "customers_credit_term_days_check" CHECK ("credit_term_days" IS NULL OR ("credit_term_days" BETWEEN 1 AND 365));

-- One primary contact per customer (HU-CRM-07)
CREATE UNIQUE INDEX "customer_contacts_one_primary" ON "customer_contacts" ("customer_id") WHERE "is_primary";

-- Opportunity amounts are never negative
ALTER TABLE "opportunities" ADD CONSTRAINT "opportunities_amount_check" CHECK ("amount" >= 0);

-- Default sectors of every existing company (decision #63)
INSERT INTO "customer_sectors" ("id", "company_id", "name", "position", "updated_at")
SELECT gen_random_uuid(), c."id", s."name", s."position", CURRENT_TIMESTAMP
FROM "companies" AS c
CROSS JOIN (VALUES
    ('Minería', 1), ('Transporte / flotas', 2), ('Industria', 3), ('Agro', 4), ('Construcción', 5), ('Taller', 6), ('Otro', 7)
) AS s("name", "position");
