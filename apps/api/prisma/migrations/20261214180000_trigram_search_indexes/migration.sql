-- Trigram (pg_trgm) GIN indexes for the ILIKE '%text%' filters behind Prisma `contains … mode: 'insensitive'`.
-- Plain CREATE INDEX on purpose: `prisma migrate deploy` sends the file as one multi-statement script, which runs in an
-- implicit transaction, and CREATE INDEX CONCURRENTLY cannot. On a large production table, create the index first with
-- CONCURRENTLY by hand (docs/performance.md); `IF NOT EXISTS` makes this migration a no-op afterwards.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX IF NOT EXISTS "brands_name_trgm_idx" ON "brands" USING GIN ("name" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "categories_name_trgm_idx" ON "categories" USING GIN ("name" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "products_sku_trgm_idx" ON "products" USING GIN ("sku" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "products_manufacturer_code_trgm_idx" ON "products" USING GIN ("manufacturer_code" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "products_name_trgm_idx" ON "products" USING GIN ("name" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "transfers_number_trgm_idx" ON "transfers" USING GIN ("number" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "customers_name_trgm_idx" ON "customers" USING GIN ("name" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "customers_code_trgm_idx" ON "customers" USING GIN ("code" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "customers_document_number_trgm_idx" ON "customers" USING GIN ("document_number" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "sales_number_trgm_idx" ON "sales" USING GIN ("number" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "invoices_customer_tax_name_trgm_idx" ON "invoices" USING GIN ("customer_tax_name" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "invoices_customer_document_number_trgm_idx" ON "invoices" USING GIN ("customer_document_number" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "quotes_number_trgm_idx" ON "quotes" USING GIN ("number" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "sale_returns_number_trgm_idx" ON "sale_returns" USING GIN ("number" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "suppliers_name_trgm_idx" ON "suppliers" USING GIN ("name" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "purchase_orders_number_trgm_idx" ON "purchase_orders" USING GIN ("number" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "purchase_invoices_invoice_number_trgm_idx" ON "purchase_invoices" USING GIN ("invoice_number" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "accounts_code_trgm_idx" ON "accounts" USING GIN ("code" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "accounts_name_trgm_idx" ON "accounts" USING GIN ("name" gin_trgm_ops);
