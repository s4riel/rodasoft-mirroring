/**
 * Demo CRM data (HU-CRM-01…12): a seller, the customers CL-001…006 with their sector, term and discount, contacts, one opportunity in every
 * stage, activities that are overdue, due today and upcoming, and three segments. Idempotent: a customer that already exists (same NIT) is left
 * as it is, and the opportunities, activities and segments are only written when the company has none. Names are display data in Spanish.
 */
import { CRM_DOCUMENT_SERIES, formatCrmNumber } from '@rodasoft/domain';
import { hash } from 'argon2';
import type { Company, PrismaClient, User } from '@prisma/client';

/** The sectors every company starts with (decision #63); the migration inserts the same ones for the companies that already existed. */
export const DEFAULT_CUSTOMER_SECTORS = ['Minería', 'Transporte / flotas', 'Industria', 'Agro', 'Construcción', 'Taller', 'Otro'] as const;

export async function seedCustomerSectors(prisma: PrismaClient, companyId: string): Promise<void> {
  for (const [index, name] of DEFAULT_CUSTOMER_SECTORS.entries()) {
    await prisma.customerSector.upsert({
      where: { companyId_name: { companyId, name } },
      update: {},
      create: { companyId, name, position: index + 1 },
    });
  }
}

const DAY = 86_400_000;
const at = (offsetDays: number, hour: number) => {
  const base = new Date(Date.now() + offsetDays * DAY);
  base.setUTCHours(hour + 4, 0, 0, 0); // La Paz is UTC-4
  return base;
};

interface DemoCustomer {
  name: string;
  nit: string;
  sector: (typeof DEFAULT_CUSTOMER_SECTORS)[number];
  credit: { days?: number; untilInDays?: number } | null;
  discountPercent?: string;
  city: string;
  email: string;
  phone: string;
  contact: { name: string; role: string; whatsapp: string };
}

const CUSTOMERS: DemoCustomer[] = [
  { name: 'Minera Andina S.A.', nit: '1023456018', sector: 'Minería', credit: { days: 30 }, discountPercent: '5', city: 'Oruro', email: 'compras@mineraandina.demo', phone: '25271000', contact: { name: 'Ana Rojas', role: 'Jefa de compras', whatsapp: '71234567' } },
  { name: 'Transportes del Sur Ltda.', nit: '1023456029', sector: 'Transporte / flotas', credit: { untilInDays: 45 }, discountPercent: '3', city: 'Potosí', email: 'flota@tsur.demo', phone: '26220000', contact: { name: 'Beto Gómez', role: 'Jefe de flota', whatsapp: '72345678' } },
  { name: 'Industrias Cochabamba S.R.L.', nit: '1023456030', sector: 'Industria', credit: { days: 15 }, city: 'Cochabamba', email: 'mantenimiento@indcbba.demo', phone: '44250000', contact: { name: 'Carla Vega', role: 'Mantenimiento', whatsapp: '73456789' } },
  { name: 'Agropecuaria Valles', nit: '1023456041', sector: 'Agro', credit: null, city: 'Sacaba', email: 'ventas@valles.demo', phone: '44700000', contact: { name: 'Darío Peña', role: 'Administrador', whatsapp: '74567890' } },
  { name: 'Constructora Altiplano', nit: '1023456052', sector: 'Construcción', credit: { days: 5 }, discountPercent: '8', city: 'La Paz', email: 'obras@altiplano.demo', phone: '22400000', contact: { name: 'Elena Cruz', role: 'Compras', whatsapp: '75678901' } },
  { name: 'Taller Mecánico Pérez', nit: '1023456063', sector: 'Taller', credit: null, city: 'Cochabamba', email: 'taller@perez.demo', phone: '44600000', contact: { name: 'Felipe Pérez', role: 'Propietario', whatsapp: '76789012' } },
];

async function nextSequence(prisma: PrismaClient, companyId: string, key: string): Promise<number> {
  const [row] = await prisma.$queryRaw<{ last: bigint }[]>`
    INSERT INTO document_sequences (id, company_id, key, last)
    VALUES (gen_random_uuid(), ${companyId}::uuid, ${key}, 1)
    ON CONFLICT (company_id, key) WHERE branch_id IS NULL DO UPDATE SET last = document_sequences.last + 1
    RETURNING last`;
  return Number(row?.last ?? 0);
}

export async function seedCrm(prisma: PrismaClient, company: Company, admin: User): Promise<void> {
  await seedCustomerSectors(prisma, company.id);
  const sectors = new Map((await prisma.customerSector.findMany({ where: { companyId: company.id } })).map((sector) => [sector.name, sector.id]));

  // a seller to own the demo records, with the default "Vendedor" role
  const sellerRole = await prisma.role.findUnique({ where: { companyId_key: { companyId: company.id, key: 'seller' } } });
  let seller = admin;
  if (sellerRole) {
    seller = await prisma.user.upsert({
      where: { email: 'vendedor@rodalaser.local' },
      update: {},
      create: { email: 'vendedor@rodalaser.local', name: 'Vendedor Demo', passwordHash: await hash(process.env.SEED_ADMIN_PASSWORD ?? 'Rodalaser.2026') },
    });
    await prisma.membership.upsert({
      where: { companyId_userId: { companyId: company.id, userId: seller.id } },
      update: {},
      create: { companyId: company.id, userId: seller.id, roleId: sellerRole.id, allBranches: true },
    });
  }

  const customerIds: string[] = [];
  for (const demo of CUSTOMERS) {
    const existing = await prisma.customer.findFirst({ where: { companyId: company.id, documentType: 5, documentNumber: demo.nit } });
    if (existing) {
      customerIds.push(existing.id);
      continue;
    }
    const created = await prisma.customer.create({
      data: {
        companyId: company.id,
        name: demo.name,
        documentType: 5,
        documentNumber: demo.nit,
        sectorId: sectors.get(demo.sector) ?? null,
        assignedUserId: seller.id,
        city: demo.city,
        email: demo.email,
        phone: demo.phone,
        creditEnabled: demo.credit !== null,
        creditTermDays: demo.credit?.days ?? null,
        creditUntil: demo.credit?.untilInDays ? new Date(Date.now() + demo.credit.untilInDays * DAY) : null,
        discountType: demo.discountPercent ? 'PERCENT' : 'NONE',
        discountValue: demo.discountPercent ?? '0',
        createdById: admin.id,
        updatedById: admin.id,
      },
    });
    await prisma.customerContact.create({
      data: { companyId: company.id, customerId: created.id, name: demo.contact.name, role: demo.contact.role, phone: demo.phone, whatsapp: demo.contact.whatsapp, email: demo.email, isPrimary: true },
    });
    customerIds.push(created.id);
  }

  if ((await prisma.opportunity.count({ where: { companyId: company.id } })) === 0) {
    const stages = ['PROSPECT', 'QUOTED', 'NEGOTIATION', 'WON', 'LOST'] as const;
    const opportunityIds: string[] = [];
    for (const [index, stage] of stages.entries()) {
      const number = formatCrmNumber('opportunity', await nextSequence(prisma, company.id, CRM_DOCUMENT_SERIES.opportunity.key));
      const created = await prisma.opportunity.create({
        data: {
          companyId: company.id,
          number,
          customerId: customerIds[index] as string,
          amount: String(1500 * (index + 1)),
          expectedCloseDate: new Date(Date.now() + (10 + index * 7) * DAY),
          ownerId: seller.id,
          stage,
          lastOpenStage: stage === 'WON' ? 'NEGOTIATION' : stage === 'LOST' ? 'QUOTED' : stage,
          lostReason: stage === 'LOST' ? 'PRICE' : null,
          lostComment: stage === 'LOST' ? 'Encontró un precio menor' : null,
          closedAt: stage === 'WON' || stage === 'LOST' ? new Date() : null,
          createdById: seller.id,
          updatedById: seller.id,
        },
      });
      opportunityIds.push(created.id);
    }

    const activity = (offset: number, hour: number, type: 'CALL' | 'VISIT' | 'WHATSAPP' | 'EMAIL', customer: number, note: string, opts: { done?: string; opportunity?: number } = {}) =>
      prisma.crmActivity.create({
        data: {
          companyId: company.id,
          type,
          customerId: customerIds[customer] as string,
          opportunityId: opts.opportunity === undefined ? null : (opportunityIds[opts.opportunity] as string),
          ownerId: seller.id,
          scheduledAt: at(offset, hour),
          completedAt: opts.done ? at(offset, hour) : null,
          result: opts.done ?? null,
          note,
          createdById: seller.id,
        },
      });
    await activity(-4, 9, 'CALL', 0, 'Confirmar la cotización', { opportunity: 1 });
    await activity(-2, 15, 'VISIT', 1, 'Visita a la flota');
    await activity(0, 10, 'WHATSAPP', 2, 'Enviar catálogo de poleas', { opportunity: 2 });
    await activity(0, 16, 'EMAIL', 4, 'Mandar la cotización ajustada');
    await activity(2, 11, 'CALL', 3, 'Llamar para el seguimiento');
    await activity(-1, 12, 'CALL', 0, 'Llamada de presentación', { done: 'Pidió cotización de rodamientos SKF', opportunity: 1 });
  }

  if ((await prisma.customerSegment.count({ where: { companyId: company.id } })) === 0) {
    const segments = [
      { name: 'Minería con descuento', rules: { sectorId: sectors.get('Minería'), minDiscountPercent: '5' }, status: 'ACTIVE' as const },
      { name: 'Clientes sin compra reciente', rules: { lastPurchaseOverDays: 60 }, status: 'ACTIVE' as const },
      { name: 'Crédito a 30 días', rules: { creditTerm: { mode: 'DAYS', days: 30 } }, status: 'DRAFT' as const },
    ];
    for (const segment of segments) {
      await prisma.customerSegment.create({
        data: {
          companyId: company.id,
          code: formatCrmNumber('segment', await nextSequence(prisma, company.id, CRM_DOCUMENT_SERIES.segment.key)),
          name: segment.name,
          rules: segment.rules as object,
          status: segment.status,
          ownerId: admin.id,
          createdById: admin.id,
          updatedById: admin.id,
        },
      });
    }
  }
}
