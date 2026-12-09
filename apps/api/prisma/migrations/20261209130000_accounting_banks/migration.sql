-- CreateEnum
CREATE TYPE "BankMovementType" AS ENUM ('DEPOSIT', 'WITHDRAWAL', 'TRANSFER', 'CHARGE', 'ITF', 'INTEREST');

-- CreateEnum
CREATE TYPE "BankMovementStatus" AS ENUM ('REGISTERED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "BankReconciliationStatus" AS ENUM ('OPEN', 'CLOSED');

-- CreateEnum
CREATE TYPE "BankMatchKind" AS ENUM ('SUGGESTED', 'MANUAL');

-- AlterTable
ALTER TABLE "payment_accounts" ADD COLUMN     "pos_methods" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "reconcile_from" DATE,
ADD COLUMN     "reconcile_opening_balance" DECIMAL(14,2),
ADD COLUMN     "statement_template" JSONB;

-- AlterTable
ALTER TABLE "journal_lines" ADD COLUMN     "bank_account_id" UUID;

-- CreateTable
CREATE TABLE "bank_movements" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "type" "BankMovementType" NOT NULL,
    "bank_account_id" UUID NOT NULL,
    "counter_bank_account_id" UUID,
    "register_id" UUID,
    "shift_id" UUID,
    "date" DATE NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "counter_amount" DECIMAL(14,2),
    "currency" "Currency" NOT NULL,
    "exchange_rate" DECIMAL(14,4),
    "reference" TEXT,
    "gloss" TEXT NOT NULL,
    "status" "BankMovementStatus" NOT NULL DEFAULT 'REGISTERED',
    "cancel_reason" TEXT,
    "cancelled_at" TIMESTAMPTZ(3),
    "cancelled_by_id" UUID,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "bank_movements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bank_statements" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "bank_account_id" UUID NOT NULL,
    "period" TEXT NOT NULL,
    "file_name" TEXT NOT NULL,
    "opening_balance" DECIMAL(14,2) NOT NULL,
    "closing_balance" DECIMAL(14,2) NOT NULL,
    "line_count" INTEGER NOT NULL,
    "imported_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bank_statements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bank_statement_lines" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "statement_id" UUID NOT NULL,
    "bank_account_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "description" TEXT NOT NULL,
    "reference" TEXT,
    "amount" DECIMAL(14,2) NOT NULL,
    "balance" DECIMAL(14,2),
    "fingerprint" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bank_statement_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bank_reconciliations" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "bank_account_id" UUID NOT NULL,
    "period" TEXT NOT NULL,
    "status" "BankReconciliationStatus" NOT NULL DEFAULT 'OPEN',
    "statement_balance" DECIMAL(14,2),
    "book_balance" DECIMAL(14,2),
    "closed_at" TIMESTAMPTZ(3),
    "closed_by_id" UUID,
    "reopened_at" TIMESTAMPTZ(3),
    "reopened_by_id" UUID,
    "reopen_reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "bank_reconciliations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bank_matches" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "reconciliation_id" UUID NOT NULL,
    "group_id" UUID NOT NULL,
    "statement_line_id" UUID,
    "journal_line_id" UUID,
    "kind" "BankMatchKind" NOT NULL,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bank_matches_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "bank_movements_company_id_bank_account_id_date_idx" ON "bank_movements"("company_id", "bank_account_id", "date" DESC);

-- CreateIndex
CREATE INDEX "bank_movements_company_id_status_idx" ON "bank_movements"("company_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "bank_movements_company_id_number_key" ON "bank_movements"("company_id", "number");

-- CreateIndex
CREATE INDEX "bank_statements_company_id_bank_account_id_period_idx" ON "bank_statements"("company_id", "bank_account_id", "period");

-- CreateIndex
CREATE INDEX "bank_statement_lines_company_id_bank_account_id_date_idx" ON "bank_statement_lines"("company_id", "bank_account_id", "date");

-- CreateIndex
CREATE INDEX "bank_statement_lines_statement_id_idx" ON "bank_statement_lines"("statement_id");

-- CreateIndex
CREATE UNIQUE INDEX "bank_statement_lines_company_id_bank_account_id_fingerprint_key" ON "bank_statement_lines"("company_id", "bank_account_id", "fingerprint");

-- CreateIndex
CREATE INDEX "bank_reconciliations_company_id_period_status_idx" ON "bank_reconciliations"("company_id", "period", "status");

-- CreateIndex
CREATE UNIQUE INDEX "bank_reconciliations_company_id_bank_account_id_period_key" ON "bank_reconciliations"("company_id", "bank_account_id", "period");

-- CreateIndex
CREATE UNIQUE INDEX "bank_matches_statement_line_id_key" ON "bank_matches"("statement_line_id");

-- CreateIndex
CREATE UNIQUE INDEX "bank_matches_journal_line_id_key" ON "bank_matches"("journal_line_id");

-- CreateIndex
CREATE INDEX "bank_matches_reconciliation_id_group_id_idx" ON "bank_matches"("reconciliation_id", "group_id");

-- CreateIndex
CREATE INDEX "journal_lines_company_id_bank_account_id_idx" ON "journal_lines"("company_id", "bank_account_id");

-- AddForeignKey
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_bank_account_id_fkey" FOREIGN KEY ("bank_account_id") REFERENCES "payment_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_movements" ADD CONSTRAINT "bank_movements_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_movements" ADD CONSTRAINT "bank_movements_bank_account_id_fkey" FOREIGN KEY ("bank_account_id") REFERENCES "payment_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_movements" ADD CONSTRAINT "bank_movements_counter_bank_account_id_fkey" FOREIGN KEY ("counter_bank_account_id") REFERENCES "payment_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_movements" ADD CONSTRAINT "bank_movements_register_id_fkey" FOREIGN KEY ("register_id") REFERENCES "cash_registers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_movements" ADD CONSTRAINT "bank_movements_shift_id_fkey" FOREIGN KEY ("shift_id") REFERENCES "cash_shifts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_statements" ADD CONSTRAINT "bank_statements_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_statements" ADD CONSTRAINT "bank_statements_bank_account_id_fkey" FOREIGN KEY ("bank_account_id") REFERENCES "payment_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_statement_lines" ADD CONSTRAINT "bank_statement_lines_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_statement_lines" ADD CONSTRAINT "bank_statement_lines_statement_id_fkey" FOREIGN KEY ("statement_id") REFERENCES "bank_statements"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_statement_lines" ADD CONSTRAINT "bank_statement_lines_bank_account_id_fkey" FOREIGN KEY ("bank_account_id") REFERENCES "payment_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_reconciliations" ADD CONSTRAINT "bank_reconciliations_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_reconciliations" ADD CONSTRAINT "bank_reconciliations_bank_account_id_fkey" FOREIGN KEY ("bank_account_id") REFERENCES "payment_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_matches" ADD CONSTRAINT "bank_matches_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_matches" ADD CONSTRAINT "bank_matches_reconciliation_id_fkey" FOREIGN KEY ("reconciliation_id") REFERENCES "bank_reconciliations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_matches" ADD CONSTRAINT "bank_matches_statement_line_id_fkey" FOREIGN KEY ("statement_line_id") REFERENCES "bank_statement_lines"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_matches" ADD CONSTRAINT "bank_matches_journal_line_id_fkey" FOREIGN KEY ("journal_line_id") REFERENCES "journal_lines"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Integrity
ALTER TABLE "bank_movements" ADD CONSTRAINT "bank_movements_amount_check" CHECK ("amount" > 0);
ALTER TABLE "bank_movements" ADD CONSTRAINT "bank_movements_counter_check"
  CHECK (("type" = 'TRANSFER') = ("counter_bank_account_id" IS NOT NULL AND "counter_amount" IS NOT NULL AND "counter_amount" > 0));
ALTER TABLE "bank_matches" ADD CONSTRAINT "bank_matches_one_side_check"
  CHECK (("statement_line_id" IS NULL) <> ("journal_line_id" IS NULL));

-- Backfill (HU-CON-04): tag the lines the automatic entries already booked to a bank account, so they show in its book movements.
-- Supplier payments: the one line on the account of the paying bank.
UPDATE "journal_lines" AS jl
SET "bank_account_id" = sp."payment_account_id"
FROM "journal_entries" AS je, "supplier_payments" AS sp
WHERE je."id" = jl."entry_id"
  AND je."source_type" = 'SUPPLIER_PAYMENT'
  AND je."source_event" = 'supplier-payment.paid'
  AND sp."id" = je."source_id"
  AND sp."company_id" = je."company_id"
  AND jl."account_id" IN (
    SELECT m."account_id" FROM "account_mappings" AS m
    WHERE m."company_id" = jl."company_id" AND m."account_id" IS NOT NULL AND m."role" IN ('bank:' || sp."payment_account_id"::text, 'bank.bob', 'bank.usd')
  );

-- Store-credit refunds (and their cancellation): the one line on the account of the bank.
UPDATE "journal_lines" AS jl
SET "bank_account_id" = r."payment_account_id"
FROM "journal_entries" AS je, "store_credit_refunds" AS r
WHERE je."id" = jl."entry_id"
  AND je."source_type" = 'STORE_CREDIT_REFUND'
  AND je."source_event" IN ('store-credit.refunded', 'store-credit.refund-cancelled')
  AND r."id" = je."source_id"
  AND r."company_id" = je."company_id"
  AND r."payment_account_id" IS NOT NULL
  AND jl."account_id" IN (
    SELECT m."account_id" FROM "account_mappings" AS m
    WHERE m."company_id" = jl."company_id" AND m."account_id" IS NOT NULL AND m."role" IN ('bank:' || r."payment_account_id"::text, 'bank.bob')
  );

-- Collections (and their cancellation): one debit line per bank tender, in tender order, on the account of its bank.
WITH bank_accounts AS (
  SELECT DISTINCT m."company_id", m."account_id" FROM "account_mappings" AS m
  WHERE m."account_id" IS NOT NULL AND (m."role" LIKE 'bank:%' OR m."role" IN ('bank.bob', 'bank.usd'))
),
bank_lines AS (
  SELECT jl."id" AS line_id, je."source_id" AS collection_id,
         ROW_NUMBER() OVER (PARTITION BY je."id" ORDER BY jl."line_no") AS n
  FROM "journal_lines" AS jl
  JOIN "journal_entries" AS je ON je."id" = jl."entry_id"
  JOIN bank_accounts AS ba ON ba."company_id" = jl."company_id" AND ba."account_id" = jl."account_id"
  WHERE je."source_type" = 'COLLECTION' AND je."source_event" IN ('collection.registered', 'collection.cancelled')
),
bank_tenders AS (
  SELECT t."collection_id", t."payment_account_id",
         ROW_NUMBER() OVER (PARTITION BY t."collection_id" ORDER BY t."id") AS n
  FROM "collection_tenders" AS t
  WHERE t."payment_account_id" IS NOT NULL
)
UPDATE "journal_lines" AS jl
SET "bank_account_id" = bt."payment_account_id"
FROM bank_lines AS bl, bank_tenders AS bt
WHERE jl."id" = bl.line_id AND bt."collection_id" = bl.collection_id AND bt.n = bl.n;
