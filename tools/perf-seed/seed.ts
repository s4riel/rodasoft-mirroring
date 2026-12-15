/**
 * Volume seed for the local staging database: adds synthetic products, stock movements and journal lines so queries
 * can be measured at production-like volume (see docs/performance.md).
 *
 *   pnpm perf:seed                     # 50k products, 500k stock movements, 200k journal lines
 *   pnpm perf:seed -- --products 10000 --movements 100000 --lines 40000 --company <slug>
 *
 * Needs the staging database already seeded (`pnpm staging:db:deploy && pnpm staging:db:seed`): it reuses the
 * company, a brand, a category, a warehouse, a user and two postable accounts. Everything is inserted with
 * set-based SQL (`generate_series`), and the rows are tagged (`PERF-` SKUs, `perf-seed` gloss) so `--clean` removes them.
 * It refuses to run unless DATABASE_URL points to a database whose name contains "staging" or "perf".
 */
import { PrismaClient } from '@prisma/client';

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

async function main() {
  const url = process.env['DATABASE_URL'] ?? '';
  if (!/(staging|perf)/i.test(url.split('/').pop() ?? '')) {
    throw new Error('Refusing to run: DATABASE_URL must point to a staging/perf database (use `pnpm perf:seed`).');
  }
  const products = Number(arg('products', '50000'));
  const movements = Number(arg('movements', '500000'));
  const lines = Number(arg('lines', '200000'));
  const slug = arg('company', '');
  const prisma = new PrismaClient();
  try {
    const company = await prisma.company.findFirst({ where: slug ? { slug } : {}, select: { id: true, slug: true } });
    if (!company) throw new Error('No company found: run `pnpm staging:db:seed` first.');
    const companyId = company.id;

    if (process.argv.includes('--clean')) {
      await prisma.$executeRawUnsafe(`DELETE FROM stock_movements WHERE company_id = $1::uuid AND reason = 'perf-seed'`, companyId);
      await prisma.$executeRawUnsafe(`DELETE FROM journal_entries WHERE company_id = $1::uuid AND gloss LIKE 'perf-seed%'`, companyId);
      await prisma.$executeRawUnsafe(`DELETE FROM products WHERE company_id = $1::uuid AND sku LIKE 'PERF-%'`, companyId);
      console.log('perf-seed rows removed');
      return;
    }

    const [brand] = await prisma.$queryRawUnsafe<{ id: string }[]>(`SELECT id FROM brands WHERE company_id = $1::uuid LIMIT 1`, companyId);
    const [category] = await prisma.$queryRawUnsafe<{ id: string }[]>(`SELECT id FROM categories WHERE company_id = $1::uuid LIMIT 1`, companyId);
    const [warehouse] = await prisma.$queryRawUnsafe<{ id: string }[]>(`SELECT id FROM warehouses WHERE company_id = $1::uuid LIMIT 1`, companyId);
    const accounts = await prisma.$queryRawUnsafe<{ id: string }[]>(
      `SELECT id FROM accounts WHERE company_id = $1::uuid AND is_postable = true LIMIT 2`,
      companyId,
    );
    const [fiscalYear] = await prisma.$queryRawUnsafe<{ id: string }[]>(
      `SELECT id FROM fiscal_years WHERE company_id = $1::uuid ORDER BY year DESC LIMIT 1`,
      companyId,
    );
    if (!fiscalYear) throw new Error('Missing fiscal year: provision accounting for the staging company first.');
    if (!brand || !category || !warehouse || accounts.length < 2) {
      throw new Error('Missing brand/category/warehouse/postable accounts: provision the staging company first.');
    }

    const t0 = Date.now();
    console.log(`company ${company.slug}: inserting ${products} products…`);
    await prisma.$executeRawUnsafe(
      `INSERT INTO products (id, company_id, sku, manufacturer_code, brand_id, category_id, name, sale_price, cost, status, updated_at)
       SELECT gen_random_uuid(), $1::uuid, 'PERF-' || lpad(g::text, 7, '0'), 'MC-' || g,
              $2::uuid, $3::uuid,
              (ARRAY['Rodamiento','Retén','Correa','Cadena','Sello','Casquillo','Polea'])[1 + g % 7] || ' ' || (6000 + g % 900)::text || '-2RS ' || md5(g::text),
              10 + (g % 500), 5 + (g % 250), 'ACTIVE', now()
       FROM generate_series(1, $4::int) g
       ON CONFLICT DO NOTHING`,
      companyId, brand.id, category.id, products,
    );

    console.log(`inserting ${movements} stock movements…`);
    await prisma.$executeRawUnsafe(
      `WITH p AS (SELECT id, row_number() OVER (ORDER BY id) AS rn FROM products WHERE company_id = $1::uuid AND sku LIKE 'PERF-%'),
            n AS (SELECT count(*)::int AS c FROM p)
       INSERT INTO stock_movements (id, company_id, product_id, warehouse_id, type, quantity, balance_after, reason, created_at)
       SELECT gen_random_uuid(), $1::uuid, p.id, $2::uuid, 'ADJUSTMENT_IN', 1 + g % 5, 1 + g % 500, 'perf-seed',
              now() - (g % 1000) * interval '1 hour'
       FROM generate_series(1, $3::int) g CROSS JOIN n
       JOIN p ON p.rn = 1 + g % n.c`,
      companyId, warehouse.id, movements,
    );

    const entries = Math.ceil(lines / 2);
    console.log(`inserting ${entries} journal entries / ${entries * 2} lines…`);
    await prisma.$executeRawUnsafe(
      `INSERT INTO journal_entries (id, company_id, fiscal_year_id, number, type, date, period, gloss, status, origin, total, updated_at)
       SELECT ('00000000-0000-4000-8000-' || lpad(to_hex(g), 12, '0'))::uuid, $1::uuid, $3::uuid, 900000 + g, 'ADJUSTMENT',
              (current_date - (g % 700))::date, to_char(current_date - (g % 700), 'YYYY-MM'),
              'perf-seed ' || g, 'POSTED', 'MANUAL', 100, now()
       FROM generate_series(1, $2::int) g
       ON CONFLICT DO NOTHING`,
      companyId, entries, fiscalYear.id,
    );
    await prisma.$executeRawUnsafe(
      `INSERT INTO journal_lines (id, company_id, entry_id, line_no, account_id, debit, credit, updated_at)
       SELECT gen_random_uuid(), $1::uuid, e.id, l.n, CASE WHEN l.n = 1 THEN $2::uuid ELSE $3::uuid END,
              CASE WHEN l.n = 1 THEN 100 ELSE 0 END, CASE WHEN l.n = 2 THEN 100 ELSE 0 END, now()
       FROM journal_entries e, (VALUES (1), (2)) AS l(n)
       WHERE e.company_id = $1::uuid AND e.gloss LIKE 'perf-seed%'
       ON CONFLICT DO NOTHING`,
      companyId, accounts[0].id, accounts[1].id,
    );
    await prisma.$executeRawUnsafe('ANALYZE products');
    await prisma.$executeRawUnsafe('ANALYZE stock_movements');
    await prisma.$executeRawUnsafe('ANALYZE journal_entries');
    await prisma.$executeRawUnsafe('ANALYZE journal_lines');
    console.log(`done in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
