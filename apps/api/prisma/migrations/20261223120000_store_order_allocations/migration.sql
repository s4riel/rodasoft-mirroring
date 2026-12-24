-- Web orders gathered from several warehouses (store block S4).
ALTER TABLE "transfers" ADD COLUMN "sales_order_id" UUID;
ALTER TABLE "transfer_items" ADD COLUMN "claimed_quantity" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "sales_order_allocations" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "order_item_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "quantity" INTEGER NOT NULL,

    CONSTRAINT "sales_order_allocations_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "sales_order_allocations_quantity_check" CHECK ("quantity" >= 0)
);

CREATE UNIQUE INDEX "sales_order_allocations_order_item_id_warehouse_id_key" ON "sales_order_allocations"("order_item_id", "warehouse_id");
CREATE INDEX "sales_order_allocations_company_id_order_id_idx" ON "sales_order_allocations"("company_id", "order_id");
CREATE INDEX "sales_order_allocations_company_id_warehouse_id_idx" ON "sales_order_allocations"("company_id", "warehouse_id");
CREATE INDEX "transfers_company_id_sales_order_id_idx" ON "transfers"("company_id", "sales_order_id");

ALTER TABLE "transfers" ADD CONSTRAINT "transfers_sales_order_id_fkey" FOREIGN KEY ("sales_order_id") REFERENCES "sales_orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "sales_order_allocations" ADD CONSTRAINT "sales_order_allocations_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "sales_order_allocations" ADD CONSTRAINT "sales_order_allocations_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "sales_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "sales_order_allocations" ADD CONSTRAINT "sales_order_allocations_order_item_id_fkey" FOREIGN KEY ("order_item_id") REFERENCES "sales_order_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "sales_order_allocations" ADD CONSTRAINT "sales_order_allocations_warehouse_id_fkey" FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
