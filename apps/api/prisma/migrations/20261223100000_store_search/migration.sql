-- Store search (S2): trigram indexes over the texts as the search compares them (lowercased, without accents; codes without separators).
-- The expressions must stay identical to the ones of `apps/api/src/modules/store/search/store-search.sql.ts`.
-- Measured with 20 000 products: without them the autocomplete query takes about 330 ms, because every row is normalized on each keystroke.
CREATE INDEX IF NOT EXISTS "products_name_search_idx" ON "products" USING GIN ((translate(lower("name"), 'áàäâãéèëêíìïîóòöôõúùüûñç', 'aaaaaeeeeiiiiooooouuuunc')) gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "products_manufacturer_code_search_idx" ON "products" USING GIN ((translate(lower("manufacturer_code"), 'áàäâãéèëêíìïîóòöôõúùüûñç -./\_,;:()[]{}+*#''"&', 'aaaaaeeeeiiiiooooouuuunc')) gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "products_sku_search_idx" ON "products" USING GIN ((translate(lower("sku"), 'áàäâãéèëêíìïîóòöôõúùüûñç -./\_,;:()[]{}+*#''"&', 'aaaaaeeeeiiiiooooouuuunc')) gin_trgm_ops);
