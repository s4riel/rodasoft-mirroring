-- CreateEnum
CREATE TYPE "PendingPostingStatus" AS ENUM ('WAITING', 'RESOLVED', 'DISMISSED');

-- AlterTable
ALTER TABLE "journal_entries" ADD COLUMN     "created_by_id" UUID,
ADD COLUMN     "fiscal_year_id" UUID,
ADD COLUMN     "reversal_reason" TEXT,
ADD COLUMN     "total" DECIMAL(14,2) NOT NULL DEFAULT 0,
ADD COLUMN     "void_reason" TEXT,
ADD COLUMN     "voided_at" TIMESTAMPTZ(3),
ADD COLUMN     "voided_by_id" UUID,
ALTER COLUMN "outbox_id" SET DATA TYPE TEXT;

-- CreateTable
CREATE TABLE "journal_sequences" (
    "company_id" UUID NOT NULL,
    "fiscal_year" INTEGER NOT NULL,
    "type" "JournalEntryType" NOT NULL,
    "last_number" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "journal_sequences_pkey" PRIMARY KEY ("company_id","fiscal_year","type")
);

-- CreateTable
CREATE TABLE "journal_attachments" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "entry_id" UUID NOT NULL,
    "file_key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "uploaded_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "journal_attachments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pending_postings" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "outbox_id" TEXT NOT NULL,
    "event" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "source_type" TEXT NOT NULL,
    "source_id" UUID NOT NULL,
    "source_number" TEXT,
    "source_date" DATE,
    "reason_code" TEXT NOT NULL,
    "reason_detail" TEXT,
    "status" "PendingPostingStatus" NOT NULL DEFAULT 'WAITING',
    "attempts" INTEGER NOT NULL DEFAULT 1,
    "last_attempt_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolved_entry_id" UUID,
    "resolved_at" TIMESTAMPTZ(3),
    "dismissed_by_id" UUID,
    "dismissed_at" TIMESTAMPTZ(3),
    "dismiss_reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "pending_postings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "journal_attachments_company_id_entry_id_idx" ON "journal_attachments"("company_id", "entry_id");

-- CreateIndex
CREATE UNIQUE INDEX "pending_postings_outbox_id_key" ON "pending_postings"("outbox_id");

-- CreateIndex
CREATE INDEX "pending_postings_company_id_status_idx" ON "pending_postings"("company_id", "status");

-- CreateIndex
CREATE INDEX "pending_postings_company_id_source_type_source_id_idx" ON "pending_postings"("company_id", "source_type", "source_id");

-- CreateIndex
CREATE INDEX "journal_entries_company_id_date_idx" ON "journal_entries"("company_id", "date");

-- CreateIndex
CREATE UNIQUE INDEX "journal_entries_company_id_fiscal_year_id_type_number_key" ON "journal_entries"("company_id", "fiscal_year_id", "type", "number");

-- CreateIndex
CREATE INDEX "journal_lines_company_id_party_type_party_id_idx" ON "journal_lines"("company_id", "party_type", "party_id");

-- AddForeignKey
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_fiscal_year_id_fkey" FOREIGN KEY ("fiscal_year_id") REFERENCES "fiscal_years"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_sequences" ADD CONSTRAINT "journal_sequences_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_attachments" ADD CONSTRAINT "journal_attachments_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_attachments" ADD CONSTRAINT "journal_attachments_entry_id_fkey" FOREIGN KEY ("entry_id") REFERENCES "journal_entries"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pending_postings" ADD CONSTRAINT "pending_postings_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A posted or reversed entry always has its fiscal year and number: the number is what makes the books legal.
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_numbered_when_posted"
  CHECK ("status" NOT IN ('POSTED', 'REVERSED') OR ("number" IS NOT NULL AND "fiscal_year_id" IS NOT NULL));

-- Gap-free numbering per company, fiscal year and type (decision #71). The row lock taken by the upsert is held until the end of the calling
-- transaction, so concurrent postings of one type queue up and a rolled-back posting gives its number back.
CREATE FUNCTION next_journal_number(p_company uuid, p_year integer, p_type text) RETURNS integer
LANGUAGE plpgsql AS $$
DECLARE
  next_number integer;
BEGIN
  INSERT INTO journal_sequences (company_id, fiscal_year, type, last_number)
  VALUES (p_company, p_year, p_type::"JournalEntryType", 1)
  ON CONFLICT (company_id, fiscal_year, type) DO UPDATE SET last_number = journal_sequences.last_number + 1
  RETURNING last_number INTO next_number;
  RETURN next_number;
END;
$$;
