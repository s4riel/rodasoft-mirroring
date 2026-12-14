-- CreateEnum
CREATE TYPE "PurchaseDocumentKind" AS ENUM ('INVOICE', 'NO_INVOICE');

-- CreateEnum
CREATE TYPE "WithholdingKind" AS ENUM ('GOODS', 'SERVICES');

-- CreateEnum
CREATE TYPE "WithholdingStatus" AS ENUM ('ACTIVE', 'CANCELLED');

-- CreateEnum
CREATE TYPE "TaxForm" AS ENUM ('F200', 'F400', 'F570', 'F410', 'F608', 'F500');

-- CreateEnum
CREATE TYPE "TaxReturnStatus" AS ENUM ('DRAFT', 'FILED', 'PAID');

-- AlterTable
ALTER TABLE "purchase_invoices" ADD COLUMN     "document_kind" "PurchaseDocumentKind" NOT NULL DEFAULT 'INVOICE',
ADD COLUMN     "withholding_kind" "WithholdingKind" NOT NULL DEFAULT 'GOODS';

-- CreateTable
CREATE TABLE "tax_returns" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "form" "TaxForm" NOT NULL,
    "period" TEXT NOT NULL,
    "status" "TaxReturnStatus" NOT NULL DEFAULT 'DRAFT',
    "figures" JSONB,
    "adjustments" JSONB NOT NULL DEFAULT '[]',
    "manual_amount" DECIMAL(14,2),
    "amount_to_pay" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "carry_forward" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "order_number" TEXT,
    "filed_on" DATE,
    "filed_at" TIMESTAMPTZ(3),
    "filed_by_id" UUID,
    "filing_cycle" INTEGER NOT NULL DEFAULT 0,
    "paid_on" DATE,
    "paid_at" TIMESTAMPTZ(3),
    "paid_amount" DECIMAL(14,2),
    "payment_account_id" UUID,
    "paid_by_id" UUID,
    "reopen_reason" TEXT,
    "reopened_at" TIMESTAMPTZ(3),
    "reopened_by_id" UUID,
    "provision_amount" DECIMAL(14,2),
    "provisioned_at" TIMESTAMPTZ(3),
    "provisioned_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "tax_returns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tax_reminders" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "form" "TaxForm" NOT NULL,
    "period" TEXT NOT NULL,
    "due_date" DATE NOT NULL,
    "sent_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tax_reminders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "withholdings" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "payment_id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "kind" "WithholdingKind" NOT NULL,
    "base" DECIMAL(14,2) NOT NULL,
    "iue_amount" DECIMAL(14,2) NOT NULL,
    "it_amount" DECIMAL(14,2) NOT NULL,
    "iue_rate" DECIMAL(5,2) NOT NULL,
    "it_rate" DECIMAL(5,2) NOT NULL,
    "grossed_up" BOOLEAN NOT NULL,
    "status" "WithholdingStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "withholdings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "tax_returns_company_id_status_idx" ON "tax_returns"("company_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "tax_returns_company_id_form_period_key" ON "tax_returns"("company_id", "form", "period");

-- CreateIndex
CREATE UNIQUE INDEX "tax_reminders_company_id_form_period_key" ON "tax_reminders"("company_id", "form", "period");

-- CreateIndex
CREATE INDEX "withholdings_company_id_created_at_idx" ON "withholdings"("company_id", "created_at");

-- CreateIndex
CREATE INDEX "withholdings_payment_id_idx" ON "withholdings"("payment_id");

-- CreateIndex
CREATE UNIQUE INDEX "withholdings_company_id_number_key" ON "withholdings"("company_id", "number");

-- AddForeignKey
ALTER TABLE "tax_returns" ADD CONSTRAINT "tax_returns_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tax_returns" ADD CONSTRAINT "tax_returns_payment_account_id_fkey" FOREIGN KEY ("payment_account_id") REFERENCES "payment_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tax_reminders" ADD CONSTRAINT "tax_reminders_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "withholdings" ADD CONSTRAINT "withholdings_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "withholdings" ADD CONSTRAINT "withholdings_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "supplier_payments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "withholdings" ADD CONSTRAINT "withholdings_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "purchase_invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- A withholding and a tax figure are never negative
ALTER TABLE "withholdings" ADD CONSTRAINT "withholdings_amounts_check" CHECK ("base" > 0 AND "iue_amount" >= 0 AND "it_amount" >= 0);
ALTER TABLE "tax_returns" ADD CONSTRAINT "tax_returns_amounts_check" CHECK ("amount_to_pay" >= 0 AND "carry_forward" >= 0);
