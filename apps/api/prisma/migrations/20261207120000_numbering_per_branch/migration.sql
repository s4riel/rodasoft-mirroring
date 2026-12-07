-- HU-CFG-04 · Document numbering per branch: a series is company + document type + branch.

-- 1. Short code of the branch, printed inside the numbers of its series (V-HK-000123).
ALTER TABLE "branches" ADD COLUMN "short_code" TEXT;

-- Initials of the name (Huayna Kapac → HK); one word → its first 3 letters; nothing usable → B + SIN code.
-- A repeated code gets the SIN code appended, so the unique index below always holds.
WITH base AS (
  SELECT
    id,
    company_id,
    code,
    CASE
      WHEN length(regexp_replace(initcap(name), '[^A-Z]', '', 'g')) >= 2
        THEN left(regexp_replace(initcap(name), '[^A-Z]', '', 'g'), 4)
      WHEN length(regexp_replace(upper(name), '[^A-Z0-9]', '', 'g')) >= 1
        THEN left(regexp_replace(upper(name), '[^A-Z0-9]', '', 'g'), 3)
      ELSE 'B' || code::text
    END AS candidate
  FROM "branches"
),
ranked AS (
  SELECT id, company_id, code, candidate, row_number() OVER (PARTITION BY company_id, candidate ORDER BY code) AS n FROM base
)
UPDATE "branches" b
SET "short_code" = CASE WHEN r.n = 1 THEN r.candidate ELSE left(r.candidate, 2) || r.code::text END
FROM ranked r
WHERE b.id = r.id;

CREATE UNIQUE INDEX "branches_company_id_short_code_key" ON "branches"("company_id", "short_code");

-- 2. The branch of a series. Null is the company-wide series and the fallback of documents with no branch.
ALTER TABLE "document_sequences" ADD COLUMN "branch_id" UUID;
ALTER TABLE "document_sequences" ADD CONSTRAINT "document_sequences_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

DROP INDEX "document_sequences_company_id_key_key";
-- Two partial indexes (a plain unique index lets two null branches through, and NULLS NOT DISTINCT needs Postgres 15):
CREATE UNIQUE INDEX "document_sequences_company_key_company_wide" ON "document_sequences"("company_id", "key") WHERE "branch_id" IS NULL;
CREATE UNIQUE INDEX "document_sequences_company_key_branch" ON "document_sequences"("company_id", "key", "branch_id") WHERE "branch_id" IS NOT NULL;
CREATE INDEX "document_sequences_company_id_key_branch_id_idx" ON "document_sequences"("company_id", "key", "branch_id");

-- 3. Existing counters. Every branch of a company that already used a per-branch series gets its own row. It keeps the prefix and
-- digits of the company-wide row and starts above the highest number the branch has already issued, so no number is ever reused;
-- a branch that issued nothing starts at 1. The company-wide row stays: it numbers the documents with no branch and is the template
-- a branch created later copies its prefix and digits from.
CREATE TEMP TABLE "_issued" ("company_id" UUID, "branch_id" UUID, "key" TEXT, "highest" BIGINT);

INSERT INTO "_issued"
SELECT company_id, branch_id, 'SALE', max(NULLIF(regexp_replace(number, '\D', '', 'g'), '')::bigint) FROM "sales" GROUP BY company_id, branch_id;
INSERT INTO "_issued"
SELECT company_id, branch_id, 'ORDER', max(NULLIF(regexp_replace(number, '\D', '', 'g'), '')::bigint) FROM "sales_orders" GROUP BY company_id, branch_id;
INSERT INTO "_issued"
SELECT d.company_id, o.branch_id, 'DISPATCH', max(NULLIF(regexp_replace(d.number, '\D', '', 'g'), '')::bigint)
FROM "dispatches" d JOIN "sales_orders" o ON o.id = d.order_id GROUP BY d.company_id, o.branch_id;
INSERT INTO "_issued"
SELECT r.company_id, s.branch_id, 'RETURN', max(NULLIF(regexp_replace(r.number, '\D', '', 'g'), '')::bigint)
FROM "sale_returns" r JOIN "sales" s ON s.id = r.sale_id GROUP BY r.company_id, s.branch_id;
INSERT INTO "_issued"
SELECT c.company_id, g.branch_id, 'CASH_SHIFT', max(NULLIF(regexp_replace(c.number, '\D', '', 'g'), '')::bigint)
FROM "cash_shifts" c JOIN "cash_registers" g ON g.id = c.register_id GROUP BY c.company_id, g.branch_id;
INSERT INTO "_issued"
SELECT company_id, branch_id, 'PURCHASE_ORDER', max(NULLIF(regexp_replace(number, '\D', '', 'g'), '')::bigint) FROM "purchase_orders" GROUP BY company_id, branch_id;
INSERT INTO "_issued"
SELECT company_id, branch_id, 'GOODS_RECEIPT', max(NULLIF(regexp_replace(number, '\D', '', 'g'), '')::bigint) FROM "goods_receipts" GROUP BY company_id, branch_id;
INSERT INTO "_issued"
SELECT company_id, branch_id, 'IMPORT_FILE', max(NULLIF(regexp_replace(number, '\D', '', 'g'), '')::bigint) FROM "import_files" WHERE branch_id IS NOT NULL GROUP BY company_id, branch_id;

INSERT INTO "document_sequences" ("id", "company_id", "key", "branch_id", "last", "prefix", "padding")
SELECT gen_random_uuid(), s.company_id, s.key, b.id, COALESCE(i.highest, 0), s.prefix, s.padding
FROM "document_sequences" s
JOIN "branches" b ON b.company_id = s.company_id
LEFT JOIN "_issued" i ON i.company_id = s.company_id AND i.branch_id = b.id AND i.key = s.key
WHERE s.branch_id IS NULL
  AND s.key IN ('SALE', 'ORDER', 'DISPATCH', 'RETURN', 'CASH_SHIFT', 'PURCHASE_ORDER', 'GOODS_RECEIPT', 'IMPORT_FILE');
DROP TABLE "_issued";

-- 4. The trigger that gives a customer its code takes it from the company-wide CUSTOMER counter: its conflict target is now the
-- partial index of the company-wide rows.
CREATE OR REPLACE FUNCTION "assign_customer_code"() RETURNS trigger AS $fn$
DECLARE
    next_value bigint;
BEGIN
    IF NEW."code" IS NULL OR NEW."code" = '' THEN
        INSERT INTO "document_sequences" ("id", "company_id", "key", "last")
        VALUES (gen_random_uuid(), NEW."company_id", 'CUSTOMER', 1)
        ON CONFLICT ("company_id", "key") WHERE "branch_id" IS NULL DO UPDATE SET "last" = "document_sequences"."last" + 1
        RETURNING "last" INTO next_value;
        NEW."code" := 'CL-' || lpad(next_value::text, GREATEST(3, length(next_value::text)), '0');
    END IF;
    RETURN NEW;
END;
$fn$ LANGUAGE plpgsql;
