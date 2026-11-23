-- CreateEnum
CREATE TYPE "ImportFileStatus" AS ENUM ('ORDERED', 'SHIPPED', 'IN_CUSTOMS', 'RECEIVED', 'CLOSED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ImportCostType" AS ENUM ('FOB', 'FREIGHT', 'INSURANCE', 'DUTY', 'CUSTOMS_AGENT', 'LOCAL');

-- CreateEnum
CREATE TYPE "ApportionmentBasis" AS ENUM ('FOB_VALUE', 'WEIGHT', 'QUANTITY');

-- CreateEnum
CREATE TYPE "ApportionmentScope" AS ENUM ('ALL_PRODUCTS', 'RECEIVED_ONLY');

-- CreateEnum
CREATE TYPE "CostDecision" AS ENUM ('UPDATE', 'KEEP');

-- CreateTable
CREATE TABLE "import_files" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "purchase_order_id" UUID NOT NULL,
    "supplier_id" UUID NOT NULL,
    "currency" "Currency" NOT NULL,
    "exchange_rate" DECIMAL(14,4) NOT NULL,
    "dui" TEXT,
    "customs_agent" TEXT,
    "status" "ImportFileStatus" NOT NULL DEFAULT 'ORDERED',
    "branch_id" UUID,
    "basis" "ApportionmentBasis",
    "scope" "ApportionmentScope",
    "factor" DECIMAL(10,6),
    "cost_decision" "CostDecision",
    "comment" TEXT,
    "shipped_at" TIMESTAMPTZ(3),
    "arrived_at" TIMESTAMPTZ(3),
    "received_at" TIMESTAMPTZ(3),
    "confirmed_at" TIMESTAMPTZ(3),
    "confirmed_by_id" UUID,
    "cancelled_at" TIMESTAMPTZ(3),
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "import_files_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "import_file_items" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "import_file_id" UUID NOT NULL,
    "order_item_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "quantity" INTEGER NOT NULL,
    "fob_unit" DECIMAL(14,4) NOT NULL,
    "weight_kg" DECIMAL(10,3),
    "expenses_bob" DECIMAL(14,2),
    "final_unit_cost" DECIMAL(14,4),

    CONSTRAINT "import_file_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "import_costs" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "import_file_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "type" "ImportCostType" NOT NULL,
    "concept" TEXT NOT NULL,
    "currency" "Currency" NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "exchange_rate" DECIMAL(14,4) NOT NULL,
    "amount_bob" DECIMAL(14,2) NOT NULL,

    CONSTRAINT "import_costs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "import_files_purchase_order_id_key" ON "import_files"("purchase_order_id");

-- CreateIndex
CREATE INDEX "import_files_company_id_status_idx" ON "import_files"("company_id", "status");

-- CreateIndex
CREATE INDEX "import_files_company_id_supplier_id_idx" ON "import_files"("company_id", "supplier_id");

-- CreateIndex
CREATE UNIQUE INDEX "import_files_company_id_number_key" ON "import_files"("company_id", "number");

-- CreateIndex
CREATE INDEX "import_file_items_company_id_import_file_id_idx" ON "import_file_items"("company_id", "import_file_id");

-- CreateIndex
CREATE INDEX "import_costs_company_id_import_file_id_idx" ON "import_costs"("company_id", "import_file_id");

-- AddForeignKey
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_import_file_id_fkey" FOREIGN KEY ("import_file_id") REFERENCES "import_files"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "import_files" ADD CONSTRAINT "import_files_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "import_files" ADD CONSTRAINT "import_files_purchase_order_id_fkey" FOREIGN KEY ("purchase_order_id") REFERENCES "purchase_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "import_files" ADD CONSTRAINT "import_files_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "import_files" ADD CONSTRAINT "import_files_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "import_file_items" ADD CONSTRAINT "import_file_items_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "import_file_items" ADD CONSTRAINT "import_file_items_import_file_id_fkey" FOREIGN KEY ("import_file_id") REFERENCES "import_files"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "import_file_items" ADD CONSTRAINT "import_file_items_order_item_id_fkey" FOREIGN KEY ("order_item_id") REFERENCES "purchase_order_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "import_file_items" ADD CONSTRAINT "import_file_items_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "import_costs" ADD CONSTRAINT "import_costs_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "import_costs" ADD CONSTRAINT "import_costs_import_file_id_fkey" FOREIGN KEY ("import_file_id") REFERENCES "import_files"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- An expense is for an amount above zero.
ALTER TABLE "import_costs" ADD CONSTRAINT "import_costs_amount_positive" CHECK ("amount" > 0);
