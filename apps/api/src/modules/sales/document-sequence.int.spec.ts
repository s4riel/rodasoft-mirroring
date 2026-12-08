/**
 * Integration test of the document numbering against the real Postgres (DATABASE_URL): concurrent callers get distinct
 * consecutive numbers, and a rolled-back transaction leaves no gap. Creates throw-away companies and removes them.
 */
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { tenantExtension } from '../../common/prisma/tenant.extension';
import { nextPurchasingNumber } from '../purchasing/purchasing-numbering';
import { nextDocumentNumber } from './document-sequence';

const run = randomUUID().slice(0, 8);

let current: string | null = null;
/** Same shape as PrismaService: the client itself plus a tenant-scoped extension of it. */
class TestPrisma extends PrismaClient {
  readonly tenant = this.$extends(tenantExtension(() => current));
}
const base = new TestPrisma();

async function createCompany(tag: string): Promise<string> {
  const company = await base.company.create({
    data: { slug: `seq-${tag}-${run}`, legalName: tag, tradeName: tag, nit: `S${tag}${run}`.slice(0, 20) },
  });
  return company.id;
}

describe('nextDocumentNumber (integration, real Postgres)', () => {
  let a: string;
  let b: string;

  beforeAll(async () => {
    a = await createCompany('a');
    b = await createCompany('b');
  });

  afterAll(async () => {
    for (const companyId of [a, b]) {
      await base.documentSequence.deleteMany({ where: { companyId } });
      await base.company.delete({ where: { id: companyId } });
    }
    await base.$disconnect();
  });

  const next = (companyId: string, series: Parameters<typeof nextDocumentNumber>[2], branchId?: string) => {
    current = companyId;
    return base.tenant.$transaction((tx) => nextDocumentNumber(tx, companyId, series, branchId));
  };

  it('starts at 1 and prints the series prefix', async () => {
    expect(await next(a, 'sale')).toBe('V-000001');
    expect(await next(a, 'sale')).toBe('V-000002');
    expect(await next(a, 'quote')).toBe('COT-000001');
  });

  it('keeps one counter per company', async () => {
    expect(await next(b, 'sale')).toBe('V-000001');
    expect(await next(a, 'sale')).toBe('V-000003');
  });

  it('gives 20 concurrent callers 20 distinct consecutive numbers', async () => {
    const numbers = await Promise.all(Array.from({ length: 20 }, () => next(a, 'order')));
    expect(new Set(numbers).size).toBe(20);
    const sequences = numbers.map((n) => Number(n.slice('PED-'.length))).sort((x, y) => x - y);
    expect(sequences).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  });

  it('leaves no gap when the transaction rolls back', async () => {
    current = a;
    await expect(
      base.tenant.$transaction(async (tx) => {
        expect(await nextDocumentNumber(tx, a, 'dispatch')).toBe('DSP-000001');
        throw new Error('sale failed');
      }),
    ).rejects.toThrow('sale failed');
    expect(await next(a, 'dispatch')).toBe('DSP-000001');
  });

  describe('per branch (HU-CFG-04)', () => {
    let c: string;
    let hk: string;
    let sac: string;
    let bare: string;

    beforeAll(async () => {
      c = await createCompany('c');
      hk = (await base.branch.create({ data: { companyId: c, code: 0, name: 'Huayna Kapac', shortCode: 'HK' } })).id;
      sac = (await base.branch.create({ data: { companyId: c, code: 1, name: 'Sacaba', shortCode: 'SAC' } })).id;
      bare = (await base.branch.create({ data: { companyId: c, code: 2, name: 'Sin codigo' } })).id;
    });

    afterAll(async () => {
      await base.documentSequence.deleteMany({ where: { companyId: c } });
      await base.branch.deleteMany({ where: { companyId: c } });
      await base.company.delete({ where: { id: c } });
    });

    it('every branch counts apart and prints its code between the prefix and the number', async () => {
      expect(await next(c, 'sale', hk)).toBe('V-HK-000001');
      expect(await next(c, 'sale', hk)).toBe('V-HK-000002');
      expect(await next(c, 'sale', sac)).toBe('V-SAC-000001');
      expect(await next(c, 'order', hk)).toBe('PED-HK-000001');
    });

    it('a document with no branch, or a branch with no code, takes the company-wide number', async () => {
      expect(await next(c, 'quote')).toBe('COT-000001');
      expect(await next(c, 'sale')).toBe('V-000001');
      expect(await next(c, 'sale', bare)).toBe('V-000002');
    });

    it('purchasing documents follow the branch of the document too', async () => {
      current = c;
      expect(await base.tenant.$transaction((tx) => nextPurchasingNumber(tx, c, 'purchaseOrder', sac))).toBe('OC-SAC-0001');
      expect(await base.tenant.$transaction((tx) => nextPurchasingNumber(tx, c, 'purchaseOrder', hk))).toBe('OC-HK-0001');
      expect(await base.tenant.$transaction((tx) => nextPurchasingNumber(tx, c, 'supplier'))).toBe('PR-001');
    });

    it('a new branch starts at 1 with its series created on the first number, and the others keep counting', async () => {
      const created = (await base.branch.create({ data: { companyId: c, code: 3, name: 'Nueva', shortCode: 'NU' } })).id;
      expect(await base.documentSequence.count({ where: { companyId: c, branchId: created } })).toBe(0);
      expect(await next(c, 'sale', created)).toBe('V-NU-000001');
      expect(await base.documentSequence.count({ where: { companyId: c, branchId: created, key: 'SALE' } })).toBe(1);
      expect(await next(c, 'sale', hk)).toBe('V-HK-000003');
    });

    it('a branch series copies the prefix and digits of the company-wide row when it is created', async () => {
      await base.documentSequence.create({ data: { companyId: c, key: 'RETURN', last: 7, prefix: 'DV-', padding: 4 } });
      expect(await next(c, 'return', hk)).toBe('DV-HK-0001');
      expect(await next(c, 'return')).toBe('DV-0008');
    });

    it('gives 20 concurrent callers of two branches distinct consecutive numbers in each', async () => {
      const calls = Array.from({ length: 20 }, (_, i) => next(c, 'dispatch', i % 2 === 0 ? hk : sac));
      const numbers = await Promise.all(calls);
      for (const [code, parity] of [['HK', 0], ['SAC', 1]] as const) {
        const mine = numbers.filter((_, i) => i % 2 === parity).map((n) => Number(n.slice(`DSP-${code}-`.length))).sort((x, y) => x - y);
        expect(mine).toEqual(Array.from({ length: 10 }, (_, i) => i + 1));
      }
    });

    it('leaves no gap in the branch series when the transaction rolls back', async () => {
      current = c;
      await expect(
        base.tenant.$transaction(async (tx) => {
          expect(await nextDocumentNumber(tx, c, 'cashShift', sac)).toBe('T-SAC-0001');
          throw new Error('shift failed');
        }),
      ).rejects.toThrow('shift failed');
      expect(await next(c, 'cashShift', sac)).toBe('T-SAC-0001');
    });
  });
});
