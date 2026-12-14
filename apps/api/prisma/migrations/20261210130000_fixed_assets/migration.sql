-- CreateEnum
CREATE TYPE "AssetAcquisitionSource" AS ENUM ('PURCHASE_INVOICE', 'EXISTING', 'OTHER');

-- CreateEnum
CREATE TYPE "FixedAssetStatus" AS ENUM ('ACTIVE', 'FULLY_DEPRECIATED', 'DISPOSED', 'SOLD');

-- CreateEnum
CREATE TYPE "DepreciationRunStatus" AS ENUM ('POSTED', 'CANCELLED');

-- CreateTable
CREATE TABLE "asset_categories" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "useful_life_years" INTEGER,
    "rate_percent" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "depreciable" BOOLEAN NOT NULL DEFAULT true,
    "asset_account_id" UUID NOT NULL,
    "accumulated_account_id" UUID,
    "expense_account_id" UUID,
    "status" "RecordStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "asset_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fixed_assets" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "category_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "cost_center_id" UUID,
    "responsible_user_id" UUID,
    "responsible_name" TEXT,
    "acquisition_source" "AssetAcquisitionSource" NOT NULL,
    "acquisition_date" DATE NOT NULL,
    "acquisition_value" DECIMAL(14,2) NOT NULL,
    "residual_value" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "purchase_invoice_id" UUID,
    "counter_account_id" UUID,
    "accumulated_at_start" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "depreciation_start_period" TEXT NOT NULL,
    "status" "FixedAssetStatus" NOT NULL DEFAULT 'ACTIVE',
    "disposed_at" DATE,
    "sale_price" DECIMAL(14,2),
    "disposal_counter_account_id" UUID,
    "disposal_reason" TEXT,
    "disposed_by_id" UUID,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "fixed_assets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "depreciation_runs" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "period" TEXT NOT NULL,
    "status" "DepreciationRunStatus" NOT NULL DEFAULT 'POSTED',
    "total" DECIMAL(14,2) NOT NULL,
    "asset_count" INTEGER NOT NULL,
    "cancel_reason" TEXT,
    "cancelled_at" TIMESTAMPTZ(3),
    "cancelled_by_id" UUID,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "depreciation_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "depreciation_run_lines" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "asset_id" UUID NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "accumulated_after" DECIMAL(14,2) NOT NULL,
    "book_value_after" DECIMAL(14,2) NOT NULL,

    CONSTRAINT "depreciation_run_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "asset_categories_company_id_code_key" ON "asset_categories"("company_id", "code");

-- CreateIndex
CREATE INDEX "fixed_assets_company_id_status_idx" ON "fixed_assets"("company_id", "status");

-- CreateIndex
CREATE INDEX "fixed_assets_company_id_category_id_idx" ON "fixed_assets"("company_id", "category_id");

-- CreateIndex
CREATE INDEX "fixed_assets_company_id_branch_id_idx" ON "fixed_assets"("company_id", "branch_id");

-- CreateIndex
CREATE UNIQUE INDEX "fixed_assets_company_id_number_key" ON "fixed_assets"("company_id", "number");

-- CreateIndex
CREATE INDEX "depreciation_runs_company_id_period_idx" ON "depreciation_runs"("company_id", "period");

-- CreateIndex
CREATE INDEX "depreciation_run_lines_run_id_idx" ON "depreciation_run_lines"("run_id");

-- CreateIndex
CREATE INDEX "depreciation_run_lines_asset_id_idx" ON "depreciation_run_lines"("asset_id");

-- AddForeignKey
ALTER TABLE "asset_categories" ADD CONSTRAINT "asset_categories_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_categories" ADD CONSTRAINT "asset_categories_asset_account_id_fkey" FOREIGN KEY ("asset_account_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_categories" ADD CONSTRAINT "asset_categories_accumulated_account_id_fkey" FOREIGN KEY ("accumulated_account_id") REFERENCES "accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_categories" ADD CONSTRAINT "asset_categories_expense_account_id_fkey" FOREIGN KEY ("expense_account_id") REFERENCES "accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fixed_assets" ADD CONSTRAINT "fixed_assets_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fixed_assets" ADD CONSTRAINT "fixed_assets_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "asset_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fixed_assets" ADD CONSTRAINT "fixed_assets_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fixed_assets" ADD CONSTRAINT "fixed_assets_cost_center_id_fkey" FOREIGN KEY ("cost_center_id") REFERENCES "cost_centers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fixed_assets" ADD CONSTRAINT "fixed_assets_purchase_invoice_id_fkey" FOREIGN KEY ("purchase_invoice_id") REFERENCES "purchase_invoices"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fixed_assets" ADD CONSTRAINT "fixed_assets_counter_account_id_fkey" FOREIGN KEY ("counter_account_id") REFERENCES "accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fixed_assets" ADD CONSTRAINT "fixed_assets_disposal_counter_account_id_fkey" FOREIGN KEY ("disposal_counter_account_id") REFERENCES "accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "depreciation_runs" ADD CONSTRAINT "depreciation_runs_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "depreciation_run_lines" ADD CONSTRAINT "depreciation_run_lines_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "depreciation_run_lines" ADD CONSTRAINT "depreciation_run_lines_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "depreciation_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "depreciation_run_lines" ADD CONSTRAINT "depreciation_run_lines_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "fixed_assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- CHECK constraints
ALTER TABLE "fixed_assets" ADD CONSTRAINT "fixed_assets_value_check" CHECK ("acquisition_value" > 0);
ALTER TABLE "fixed_assets" ADD CONSTRAINT "fixed_assets_residual_check" CHECK ("residual_value" >= 0 AND "residual_value" < "acquisition_value");
ALTER TABLE "fixed_assets" ADD CONSTRAINT "fixed_assets_accumulated_check" CHECK ("accumulated_at_start" >= 0 AND "accumulated_at_start" <= "acquisition_value" - "residual_value");
ALTER TABLE "asset_categories" ADD CONSTRAINT "asset_categories_rate_check" CHECK ("rate_percent" >= 0 AND "rate_percent" <= 100);
ALTER TABLE "depreciation_run_lines" ADD CONSTRAINT "depreciation_run_lines_amount_check" CHECK ("amount" > 0);

-- One posted depreciation run per company and month (a cancelled one does not count)
CREATE UNIQUE INDEX "depreciation_runs_company_period_posted_key" ON "depreciation_runs"("company_id", "period") WHERE "status" = 'POSTED';
