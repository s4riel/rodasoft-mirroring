/**
 * Integration test of the permission sync against the real Postgres. It uses its own catalog and role keys so it never
 * changes the permissions other specs rely on.
 */
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { syncPermissions } from './permission-sync';

const prisma = new PrismaClient();
const run = randomUUID().slice(0, 8);
const oldKey = `zsync${run}.items.view`;
const newKey = `zsync${run}.items.manage`;
const otherKey = `zsync${run}.reports.view`;
const ownerRole = `zsync-owner-${run}`;
const viewerRole = `zsync-viewer-${run}`;

const roleDefaults = {
  [ownerRole]: { permissions: [oldKey, newKey, otherKey] },
  [viewerRole]: { permissions: [oldKey] },
};

const companyIds: string[] = [];
const ownerIds: string[] = [];
let customOwnerId = '';
let viewerId = '';

async function grantsOf(roleId: string): Promise<string[]> {
  const rows = await prisma.rolePermission.findMany({ where: { roleId }, select: { permissionKey: true } });
  return rows.map((r) => r.permissionKey).sort();
}

beforeAll(async () => {
  // the catalog before the deploy: only the old key exists, and both companies' owners have it
  await prisma.permission.create({ data: { key: oldKey, description: 'Ver (antes)', module: `zsync${run}` } });
  for (const n of [1, 2]) {
    const company = await prisma.company.create({ data: { slug: `zsync${n}-${run}`, legalName: `Legal ${n}`, tradeName: `Trade ${n}`, nit: `${Date.now() + n}`.slice(-10) } });
    companyIds.push(company.id);
    const owner = await prisma.role.create({ data: { companyId: company.id, key: ownerRole, name: 'Dueño', isSystem: true } });
    ownerIds.push(owner.id);
    await prisma.rolePermission.create({ data: { roleId: owner.id, permissionKey: oldKey } });
  }
  // a custom role that happens to share the key of a system role is left alone
  customOwnerId = (await prisma.role.create({ data: { companyId: companyIds[0] as string, key: `${ownerRole}-custom`, name: 'Copia', isSystem: false } })).id;
  // an administrator removed the old key from this system role in Settings › Roles y permisos
  viewerId = (await prisma.role.create({ data: { companyId: companyIds[0] as string, key: viewerRole, name: 'Consulta', isSystem: true } })).id;
});

afterAll(async () => {
  await prisma.rolePermission.deleteMany({ where: { role: { companyId: { in: companyIds } } } });
  await prisma.role.deleteMany({ where: { companyId: { in: companyIds } } });
  await prisma.company.deleteMany({ where: { id: { in: companyIds } } });
  await prisma.permission.deleteMany({ where: { key: { in: [oldKey, newKey, otherKey] } } });
  await prisma.$disconnect();
});

describe('syncPermissions', () => {
  const catalog = () => ({ [oldKey]: 'Ver elementos', [newKey]: 'Gestionar elementos', [otherKey]: 'Ver reportes' });

  it('adds the new keys and grants them to the system roles of every company', async () => {
    const result = await syncPermissions(prisma, catalog(), roleDefaults, {});

    expect(result.addedKeys.sort()).toEqual([newKey, otherKey].sort());
    expect(result.grants).toEqual({ [ownerRole]: 4 });
    for (const id of ownerIds) expect(await grantsOf(id)).toEqual([oldKey, newKey, otherKey].sort());
    // the label of an existing key is refreshed from the catalog
    expect((await prisma.permission.findUnique({ where: { key: oldKey } }))?.description).toBe('Ver elementos');
  });

  it('never re-grants a key that already existed, so removals made in Settings stay', async () => {
    expect(await grantsOf(viewerId)).toEqual([]);
  });

  it('leaves custom roles alone', async () => {
    expect(await grantsOf(customOwnerId)).toEqual([]);
  });

  it('changes nothing when run again', async () => {
    await prisma.rolePermission.delete({ where: { roleId_permissionKey: { roleId: ownerIds[0] as string, permissionKey: otherKey } } });

    const result = await syncPermissions(prisma, catalog(), roleDefaults, {});

    expect(result).toEqual({ addedKeys: [], grants: {}, replacedKeys: [], replacementGrants: 0 });
    expect(await grantsOf(ownerIds[0] as string)).toEqual([oldKey, newKey].sort());
  });
});

describe('syncPermissions · replaced keys', () => {
  const legacyKey = `zsync${run}.legacy.view`;
  const areaA = `zsync${run}.area-a.view`;
  const areaB = `zsync${run}.area-b.view`;
  const replacementRun = `zrep-${run}`;
  const companyIdsR: string[] = [];
  let systemRoleId = '';
  let customRoleId = '';
  let withoutRoleId = '';
  const catalog = () => ({ [areaA]: 'Área A', [areaB]: 'Área B' });
  const replacements = { [legacyKey]: [areaA, areaB] };

  beforeAll(async () => {
    await prisma.permission.create({ data: { key: legacyKey, description: 'Ver (antes)', module: `zsync${run}` } });
    const company = await prisma.company.create({ data: { slug: `${replacementRun}`, legalName: 'Legal R', tradeName: 'Trade R', nit: `${Date.now() + 9}`.slice(-10) } });
    companyIdsR.push(company.id);
    systemRoleId = (await prisma.role.create({ data: { companyId: company.id, key: `${replacementRun}-sys`, name: 'Sistema', isSystem: true } })).id;
    customRoleId = (await prisma.role.create({ data: { companyId: company.id, key: `${replacementRun}-custom`, name: 'Propio', isSystem: false } })).id;
    withoutRoleId = (await prisma.role.create({ data: { companyId: company.id, key: `${replacementRun}-none`, name: 'Sin', isSystem: true } })).id;
    await prisma.rolePermission.createMany({ data: [systemRoleId, customRoleId].map((roleId) => ({ roleId, permissionKey: legacyKey })) });
  });

  afterAll(async () => {
    await prisma.rolePermission.deleteMany({ where: { role: { companyId: { in: companyIdsR } } } });
    await prisma.role.deleteMany({ where: { companyId: { in: companyIdsR } } });
    await prisma.company.deleteMany({ where: { id: { in: companyIdsR } } });
    await prisma.permission.deleteMany({ where: { key: { in: [legacyKey, areaA, areaB] } } });
  });

  it('gives the new keys to every role that held the old one, system or custom, and removes the old key', async () => {
    const result = await syncPermissions(prisma, catalog(), {}, replacements);

    expect(result.replacedKeys).toEqual([legacyKey]);
    expect(result.replacementGrants).toBe(4);
    expect(await grantsOf(systemRoleId)).toEqual([areaA, areaB].sort());
    expect(await grantsOf(customRoleId)).toEqual([areaA, areaB].sort());
    // a role that never held the old key inherits nothing
    expect(await grantsOf(withoutRoleId)).toEqual([]);
    expect(await prisma.permission.findUnique({ where: { key: legacyKey } })).toBeNull();
    expect(await prisma.rolePermission.count({ where: { permissionKey: legacyKey } })).toBe(0);
  });

  it('changes nothing when run again', async () => {
    const result = await syncPermissions(prisma, catalog(), {}, replacements);

    expect(result).toEqual({ addedKeys: [], grants: {}, replacedKeys: [], replacementGrants: 0 });
    expect(await grantsOf(systemRoleId)).toEqual([areaA, areaB].sort());
  });
});
