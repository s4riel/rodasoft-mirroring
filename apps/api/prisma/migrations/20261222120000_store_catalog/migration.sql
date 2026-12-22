-- Online store (block S1, HU-WEB-02 / HU-TIE-02): visible-stock cap per product and the listing index of the public catalog.
ALTER TABLE "products" ADD COLUMN "store_stock_cap" INTEGER;
ALTER TABLE "products" ADD CONSTRAINT "products_store_stock_cap_check" CHECK ("store_stock_cap" IS NULL OR "store_stock_cap" >= 0);

-- The public list only reads published products; a partial index keeps the category / brand filters small. (Not declared in schema.prisma: Prisma has no partial indexes.)
CREATE INDEX "products_store_listing_idx" ON "products" ("company_id", "category_id", "brand_id") WHERE "is_published";
