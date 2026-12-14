-- CreateEnum
CREATE TYPE "StatementSection" AS ENUM ('SALES', 'SALES_DEDUCTIONS', 'COST_OF_SALES', 'OPERATING_EXPENSE', 'OTHER_INCOME', 'FINANCIAL_EXPENSE', 'OTHER_EXPENSE', 'INCOME_TAX');

-- CreateEnum
CREATE TYPE "LegalBook" AS ENUM ('JOURNAL', 'LEDGER', 'INVENTORY_BALANCES');

-- AlterTable
ALTER TABLE "accounts" ADD COLUMN     "statement_section" "StatementSection";

-- Backfill the income statement block on the level-2 groups of the standard chart (descendants inherit it)
UPDATE "accounts" SET "statement_section" = 'SALES' WHERE "code" = '4.1' AND "level" = 2;
UPDATE "accounts" SET "statement_section" = 'SALES_DEDUCTIONS' WHERE "code" = '4.2' AND "level" = 2;
UPDATE "accounts" SET "statement_section" = 'OTHER_INCOME' WHERE "code" = '4.3' AND "level" = 2;
UPDATE "accounts" SET "statement_section" = 'COST_OF_SALES' WHERE "code" = '5.1' AND "level" = 2;
UPDATE "accounts" SET "statement_section" = 'OPERATING_EXPENSE' WHERE "code" IN ('5.2', '5.3') AND "level" = 2;
UPDATE "accounts" SET "statement_section" = 'FINANCIAL_EXPENSE' WHERE "code" = '5.4' AND "level" = 2;
UPDATE "accounts" SET "statement_section" = 'INCOME_TAX' WHERE "code" = '5.5' AND "level" = 2;

-- CreateTable
CREATE TABLE "legal_book_exports" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "fiscal_year_id" UUID NOT NULL,
    "book" "LegalBook" NOT NULL,
    "first_folio" INTEGER NOT NULL,
    "last_folio" INTEGER NOT NULL,
    "page_count" INTEGER NOT NULL,
    "draft" BOOLEAN NOT NULL DEFAULT false,
    "generated_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "legal_book_exports_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "legal_book_exports_company_id_fiscal_year_id_book_idx" ON "legal_book_exports"("company_id", "fiscal_year_id", "book");

-- AddForeignKey
ALTER TABLE "legal_book_exports" ADD CONSTRAINT "legal_book_exports_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "legal_book_exports" ADD CONSTRAINT "legal_book_exports_fiscal_year_id_fkey" FOREIGN KEY ("fiscal_year_id") REFERENCES "fiscal_years"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
