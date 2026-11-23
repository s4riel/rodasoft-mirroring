-- CreateEnum
CREATE TYPE "PurchaseInvoiceStatus" AS ENUM ('DRAFT', 'REGISTERED', 'OBSERVED', 'VOIDED');

-- AlterTable
ALTER TABLE "purchase_book_entries" ADD COLUMN     "purchase_invoice_id" UUID;

-- CreateTable
CREATE TABLE "purchase_invoices" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "supplier_id" UUID NOT NULL,
    "invoice_number" TEXT NOT NULL,
    "authorization_code" TEXT NOT NULL DEFAULT '',
    "date" DATE NOT NULL,
    "purchase_order_id" UUID,
    "goods_receipt_id" UUID,
    "currency" "Currency" NOT NULL,
    "exchange_rate" DECIMAL(14,4) NOT NULL,
    "total" DECIMAL(14,2) NOT NULL,
    "with_vat_credit" BOOLEAN NOT NULL,
    "vat_credit" DECIMAL(14,2) NOT NULL,
    "status" "PurchaseInvoiceStatus" NOT NULL DEFAULT 'DRAFT',
    "due_date" DATE NOT NULL,
    "payment_term_days" INTEGER NOT NULL,
    "notes" TEXT,
    "registered_at" TIMESTAMPTZ(3),
    "created_by_id" UUID NOT NULL,
    "updated_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "purchase_invoices_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "purchase_invoices_company_id_status_idx" ON "purchase_invoices"("company_id", "status");

-- CreateIndex
CREATE INDEX "purchase_invoices_company_id_supplier_id_idx" ON "purchase_invoices"("company_id", "supplier_id");

-- CreateIndex
CREATE INDEX "purchase_invoices_company_id_date_idx" ON "purchase_invoices"("company_id", "date");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_invoices_company_id_supplier_id_invoice_number_aut_key" ON "purchase_invoices"("company_id", "supplier_id", "invoice_number", "authorization_code");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_book_entries_purchase_invoice_id_key" ON "purchase_book_entries"("purchase_invoice_id");

-- AddForeignKey
ALTER TABLE "purchase_book_entries" ADD CONSTRAINT "purchase_book_entries_purchase_invoice_id_fkey" FOREIGN KEY ("purchase_invoice_id") REFERENCES "purchase_invoices"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_invoices" ADD CONSTRAINT "purchase_invoices_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_invoices" ADD CONSTRAINT "purchase_invoices_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_invoices" ADD CONSTRAINT "purchase_invoices_purchase_order_id_fkey" FOREIGN KEY ("purchase_order_id") REFERENCES "purchase_orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_invoices" ADD CONSTRAINT "purchase_invoices_goods_receipt_id_fkey" FOREIGN KEY ("goods_receipt_id") REFERENCES "goods_receipts"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- A purchase invoice is for an amount above zero and its credit is never negative.
ALTER TABLE "purchase_invoices" ADD CONSTRAINT "purchase_invoices_total_positive" CHECK ("total" > 0);
ALTER TABLE "purchase_invoices" ADD CONSTRAINT "purchase_invoices_vat_credit_not_negative" CHECK ("vat_credit" >= 0);
