-- CreateEnum
CREATE TYPE "CollectionStatus" AS ENUM ('REGISTERED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "CollectionTenderMethod" AS ENUM ('CASH', 'TRANSFER', 'DEPOSIT', 'CHEQUE', 'QR', 'STORE_CREDIT');

-- CreateEnum
CREATE TYPE "StoreCreditRefundStatus" AS ENUM ('REFUNDED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "StoreCreditRefundMethod" AS ENUM ('CASH', 'TRANSFER', 'QR');

-- CreateTable
CREATE TABLE "collections" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "customer_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "total" DECIMAL(14,2) NOT NULL,
    "status" "CollectionStatus" NOT NULL DEFAULT 'REGISTERED',
    "cancel_reason" TEXT,
    "cancelled_at" TIMESTAMPTZ(3),
    "cancelled_by_id" UUID,
    "shift_id" UUID,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "collections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "collection_tenders" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "collection_id" UUID NOT NULL,
    "method" "CollectionTenderMethod" NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "payment_account_id" UUID,
    "reference" TEXT,

    CONSTRAINT "collection_tenders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "collection_allocations" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "collection_id" UUID NOT NULL,
    "sale_payment_id" UUID,
    "opening_line_id" UUID,
    "amount" DECIMAL(14,2) NOT NULL,

    CONSTRAINT "collection_allocations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "store_credit_refunds" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "customer_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "method" "StoreCreditRefundMethod" NOT NULL,
    "payment_account_id" UUID,
    "reference" TEXT,
    "shift_id" UUID,
    "status" "StoreCreditRefundStatus" NOT NULL DEFAULT 'REFUNDED',
    "cancel_reason" TEXT,
    "cancelled_at" TIMESTAMPTZ(3),
    "cancelled_by_id" UUID,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "store_credit_refunds_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "collections_company_id_customer_id_date_idx" ON "collections"("company_id", "customer_id", "date" DESC);

-- CreateIndex
CREATE INDEX "collections_company_id_status_idx" ON "collections"("company_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "collections_company_id_number_key" ON "collections"("company_id", "number");

-- CreateIndex
CREATE INDEX "collection_tenders_collection_id_idx" ON "collection_tenders"("collection_id");

-- CreateIndex
CREATE INDEX "collection_allocations_collection_id_idx" ON "collection_allocations"("collection_id");

-- CreateIndex
CREATE INDEX "collection_allocations_company_id_sale_payment_id_idx" ON "collection_allocations"("company_id", "sale_payment_id");

-- CreateIndex
CREATE INDEX "collection_allocations_company_id_opening_line_id_idx" ON "collection_allocations"("company_id", "opening_line_id");

-- CreateIndex
CREATE INDEX "store_credit_refunds_company_id_customer_id_date_idx" ON "store_credit_refunds"("company_id", "customer_id", "date" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "store_credit_refunds_company_id_number_key" ON "store_credit_refunds"("company_id", "number");

-- AddForeignKey
ALTER TABLE "collections" ADD CONSTRAINT "collections_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "collections" ADD CONSTRAINT "collections_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "collections" ADD CONSTRAINT "collections_shift_id_fkey" FOREIGN KEY ("shift_id") REFERENCES "cash_shifts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "collection_tenders" ADD CONSTRAINT "collection_tenders_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "collection_tenders" ADD CONSTRAINT "collection_tenders_collection_id_fkey" FOREIGN KEY ("collection_id") REFERENCES "collections"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "collection_tenders" ADD CONSTRAINT "collection_tenders_payment_account_id_fkey" FOREIGN KEY ("payment_account_id") REFERENCES "payment_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "collection_allocations" ADD CONSTRAINT "collection_allocations_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "collection_allocations" ADD CONSTRAINT "collection_allocations_collection_id_fkey" FOREIGN KEY ("collection_id") REFERENCES "collections"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "collection_allocations" ADD CONSTRAINT "collection_allocations_sale_payment_id_fkey" FOREIGN KEY ("sale_payment_id") REFERENCES "sale_payments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "collection_allocations" ADD CONSTRAINT "collection_allocations_opening_line_id_fkey" FOREIGN KEY ("opening_line_id") REFERENCES "journal_lines"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "store_credit_refunds" ADD CONSTRAINT "store_credit_refunds_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "store_credit_refunds" ADD CONSTRAINT "store_credit_refunds_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "store_credit_refunds" ADD CONSTRAINT "store_credit_refunds_payment_account_id_fkey" FOREIGN KEY ("payment_account_id") REFERENCES "payment_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "store_credit_refunds" ADD CONSTRAINT "store_credit_refunds_shift_id_fkey" FOREIGN KEY ("shift_id") REFERENCES "cash_shifts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Receivables rules the schema cannot say (HU-CON-03, 15).
ALTER TABLE "collections" ADD CONSTRAINT "collections_total_check" CHECK ("total" > 0);
ALTER TABLE "collection_tenders" ADD CONSTRAINT "collection_tenders_amount_check" CHECK ("amount" > 0);
-- every bank method names the account that received the money; cash and store credit do not
ALTER TABLE "collection_tenders" ADD CONSTRAINT "collection_tenders_bank_account_check"
  CHECK (("method" IN ('CASH', 'STORE_CREDIT')) = ("payment_account_id" IS NULL));
ALTER TABLE "collection_allocations" ADD CONSTRAINT "collection_allocations_amount_check" CHECK ("amount" > 0);
-- an allocation pays exactly one open item: a credit payment of a sale, or a receivable line of the opening entry
ALTER TABLE "collection_allocations" ADD CONSTRAINT "collection_allocations_one_target_check"
  CHECK (("sale_payment_id" IS NOT NULL) <> ("opening_line_id" IS NOT NULL));
ALTER TABLE "store_credit_refunds" ADD CONSTRAINT "store_credit_refunds_amount_check" CHECK ("amount" > 0);
ALTER TABLE "store_credit_refunds" ADD CONSTRAINT "store_credit_refunds_bank_account_check"
  CHECK (("method" = 'CASH') = ("payment_account_id" IS NULL));
