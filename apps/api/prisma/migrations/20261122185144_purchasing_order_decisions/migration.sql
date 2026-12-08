-- CreateEnum
CREATE TYPE "PurchaseOrderSendVia" AS ENUM ('EMAIL', 'PRINT', 'BOTH');

-- AlterTable
ALTER TABLE "purchase_orders" ADD COLUMN     "rejected_at" TIMESTAMPTZ(3),
ADD COLUMN     "send_via" "PurchaseOrderSendVia",
ADD COLUMN     "sent_to_email" TEXT;
