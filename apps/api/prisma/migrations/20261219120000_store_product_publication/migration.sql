-- Online store (block S0): publication and SEO fields on products.
-- pg_trgm and the trigram indexes on sku, manufacturer_code and name already exist (20261214180000_trigram_search_indexes); the extension is repeated as a guard.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

ALTER TABLE "products"
  ADD COLUMN "slug" TEXT,
  ADD COLUMN "seo_title" TEXT,
  ADD COLUMN "seo_description" TEXT,
  ADD COLUMN "is_published" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "featured" BOOLEAN NOT NULL DEFAULT false;

-- Backfill: slugified name + '-' + sku (same rule as `productSlug` in libs/domain). Accents are mapped with translate() so no unaccent extension is needed.
-- Two skus that differ only in punctuation or case would give the same slug, so repeats inside a company get the row id appended; an empty slug falls back to the id.
WITH base AS (
  SELECT "id", "company_id",
    NULLIF(trim(both '-' from regexp_replace(
      lower(translate("name" || ' ' || "sku", 'áàäâéèëêíìïîóòöôúùüûñçÁÀÄÂÉÈËÊÍÌÏÎÓÒÖÔÚÙÜÛÑÇ', 'aaaaeeeeiiiioooouuuuncAAAAEEEEIIIIOOOOUUUUNC')),
      '[^a-z0-9]+', '-', 'g')), '') AS slug
  FROM "products"
  WHERE "slug" IS NULL
), ranked AS (
  SELECT "id", slug, row_number() OVER (PARTITION BY "company_id", slug ORDER BY "id") AS n FROM base
)
UPDATE "products" p
SET "slug" = CASE WHEN r.slug IS NULL THEN 'producto-' || p."id"::text
                  WHEN r.n > 1 THEN r.slug || '-' || right(p."id"::text, 8)
                  ELSE r.slug END
FROM ranked r
WHERE p."id" = r."id";

CREATE UNIQUE INDEX "products_company_id_slug_key" ON "products"("company_id", "slug");
CREATE INDEX "products_company_id_is_published_featured_idx" ON "products"("company_id", "is_published", "featured");
