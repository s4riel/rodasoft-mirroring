-- Web orders of the online store (block S5a; HU-TIE-01, HU-TIE-05).
-- The hand-written indexes of document_sequences, which the Prisma schema does not declare, are left alone.

-- CreateEnum
CREATE TYPE "WebPaymentStatus" AS ENUM ('AWAITING_PROOF', 'IN_REVIEW', 'REJECTED', 'CONFIRMED', 'EXPIRED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "WebPaymentMethod" AS ENUM ('QR', 'TRANSFER');

-- CreateEnum
CREATE TYPE "WebFulfillmentType" AS ENUM ('PICKUP', 'DELIVERY');

-- AlterEnum
ALTER TYPE "SaleOrigin" ADD VALUE 'WEB';

-- AlterTable
ALTER TABLE "sales_orders" ADD COLUMN     "origin" "SaleOrigin" NOT NULL DEFAULT 'ORDER',
ALTER COLUMN "created_by_id" DROP NOT NULL;

-- CreateTable
CREATE TABLE "web_orders" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "access_token" TEXT NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "request_hash" TEXT NOT NULL,
    "payment_status" "WebPaymentStatus" NOT NULL DEFAULT 'AWAITING_PROOF',
    "payment_method" "WebPaymentMethod" NOT NULL,
    "fulfillment" "WebFulfillmentType" NOT NULL,
    "pickup_branch_id" UUID,
    "shipping_zone_id" UUID,
    "shipping_zone_name" TEXT,
    "shipping_cost" DECIMAL(14,2),
    "delivery_address" TEXT,
    "delivery_reference" TEXT,
    "contact_name" TEXT NOT NULL,
    "contact_phone" TEXT NOT NULL,
    "contact_email" TEXT,
    "billing_name" TEXT NOT NULL,
    "billing_document_type" INTEGER NOT NULL,
    "billing_document_number" TEXT NOT NULL,
    "billing_complement" TEXT,
    "notes" TEXT,
    "expires_at" TIMESTAMPTZ(3),
    "proof_file" TEXT,
    "proof_uploaded_at" TIMESTAMPTZ(3),
    "proof_count" INTEGER NOT NULL DEFAULT 0,
    "rejection_reason" TEXT,
    "reviewed_at" TIMESTAMPTZ(3),
    "reviewed_by_id" UUID,
    "payment_reference" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "web_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shipping_zones" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "city" TEXT NOT NULL,
    "cost" DECIMAL(14,2),
    "description" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "shipping_zones_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "store_pickup_points" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "opening_hours" TEXT,
    "instructions" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "store_pickup_points_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "store_payment_settings" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "bank_name" TEXT,
    "account_holder" TEXT,
    "account_number" TEXT,
    "account_type" TEXT,
    "holder_document" TEXT,
    "instructions" TEXT,
    "qr_file" TEXT,
    "qr_enabled" BOOLEAN NOT NULL DEFAULT false,
    "transfer_enabled" BOOLEAN NOT NULL DEFAULT false,
    "expiry_hours" INTEGER NOT NULL DEFAULT 24,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "store_payment_settings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "web_orders_order_id_key" ON "web_orders"("order_id");

-- CreateIndex
CREATE INDEX "web_orders_company_id_payment_status_created_at_idx" ON "web_orders"("company_id", "payment_status", "created_at" DESC);

-- CreateIndex
CREATE INDEX "web_orders_payment_status_expires_at_idx" ON "web_orders"("payment_status", "expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "web_orders_company_id_idempotency_key_key" ON "web_orders"("company_id", "idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "shipping_zones_company_id_name_key" ON "shipping_zones"("company_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "store_pickup_points_branch_id_key" ON "store_pickup_points"("branch_id");

-- CreateIndex
CREATE INDEX "store_pickup_points_company_id_idx" ON "store_pickup_points"("company_id");

-- CreateIndex
CREATE UNIQUE INDEX "store_payment_settings_company_id_key" ON "store_payment_settings"("company_id");

-- AddForeignKey
ALTER TABLE "web_orders" ADD CONSTRAINT "web_orders_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "web_orders" ADD CONSTRAINT "web_orders_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "sales_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "web_orders" ADD CONSTRAINT "web_orders_pickup_branch_id_fkey" FOREIGN KEY ("pickup_branch_id") REFERENCES "branches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shipping_zones" ADD CONSTRAINT "shipping_zones_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "store_pickup_points" ADD CONSTRAINT "store_pickup_points_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "store_pickup_points" ADD CONSTRAINT "store_pickup_points_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "store_payment_settings" ADD CONSTRAINT "store_payment_settings_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
