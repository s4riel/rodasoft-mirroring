/**
 * Integration test of the website content (S8a) against the real Postgres (DATABASE_URL). Creates two throw-away companies and removes
 * them at the end.
 */
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { AuditService } from '../../common/audit/audit.service';
import { OutboxService } from '../../common/outbox/outbox.service';
import type { PrismaService } from '../../common/prisma/prisma.service';
import { tenantExtension } from '../../common/prisma/tenant.extension';
import { StorageService } from '../../common/storage/storage.service';
import { PublicContentService } from './public-content.service';
import { ContactDto, SaveBannerDto, SaveNewsDto } from './site-content.dto';
import { WebContentService } from './web-content.service';

const run = randomUUID().slice(0, 8);
const context = new Map<string, string | null>([
  ['companyId', null],
  ['userId', null],
  ['ip', null],
  ['userAgent', null],
]);
class TestPrisma extends PrismaClient {
  readonly tenant = this.$extends(tenantExtension(() => context.get('companyId') ?? null));
}
const base = new TestPrisma();
const prisma = base as unknown as PrismaService;
const cls = {
  get: (k: string) => context.get(k) ?? null,
  set: (k: string, v: string | null) => void context.set(k, v),
} as never;
const storageDir = mkdtempSync(join(tmpdir(), 'rodasoft-web-'));
const storage = new StorageService({
  get: (key: string) => (key === 'STORAGE_LOCAL_DIR' ? storageDir : 'local'),
} as never);
const outbox = new OutboxService(prisma, cls);
const web = new WebContentService(prisma, cls, new AuditService(prisma, cls), storage);
const visitors = new PublicContentService(prisma, cls, outbox, storage);

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const companies: string[] = [];
const branches: Record<string, string> = {};
const as = (index: number) => context.set('companyId', companies[index]);
const codeOf = (promise: Promise<unknown>) =>
  promise.then(
    () => 'OK',
    (error: { getResponse?: () => { code: string } }) => error.getResponse?.().code ?? 'UNKNOWN',
  );

beforeAll(async () => {
  for (const key of ['a', 'b']) {
    const company = await base.company.create({
      data: {
        slug: `web-${key}-${run}`,
        legalName: key,
        tradeName: key,
        nit: `WB${key}${run}`.slice(0, 20),
        email: key === 'a' ? 'ventas@demo.test' : null,
      },
    });
    companies.push(company.id);
    const branch = await base.branch.create({
      data: { companyId: company.id, code: 0, name: `Casa ${key}` },
    });
    branches[key] = branch.id;
  }
  await base.branch.create({
    data: { companyId: companies[0], code: 1, name: 'Cerrada', status: 'INACTIVE' },
  });
});

afterAll(async () => {
  for (const companyId of companies) {
    const where = { companyId };
    await base.storeBranchProfile.deleteMany({ where });
    await base.storeContactMessage.deleteMany({ where });
    await base.storeBanner.deleteMany({ where });
    await base.storeNewsPost.deleteMany({ where });
    await base.outboxEvent.deleteMany({ where });
    await base.auditLog.deleteMany({ where });
    await base.branch.deleteMany({ where });
    await base.company.delete({ where: { id: companyId } });
  }
  await base.$disconnect();
  rmSync(storageDir, { recursive: true, force: true });
});

describe('branches on the web', () => {
  it('lists active branches, visible by default and without the other company', async () => {
    as(0);
    await expect(visitors.branches()).resolves.toEqual([
      expect.objectContaining({ name: 'Casa a', latitude: null, whatsapp: null }),
    ]);
  });

  it('saves the web details, audits them and can hide the branch', async () => {
    as(0);
    const input = {
      isVisible: true,
      address: 'Av. Prueba 1',
      phone: null,
      latitude: '-17.4',
      longitude: '-66.15',
      whatsapp: '59170000000',
      openingHours: 'Lunes',
    };
    await web.saveBranch(branches['a'], input);
    await expect(visitors.branches()).resolves.toEqual([
      expect.objectContaining({ address: 'Av. Prueba 1', latitude: -17.4, whatsapp: '59170000000' }),
    ]);
    await web.saveBranch(branches['a'], { ...input, isVisible: false });
    await expect(visitors.branches()).resolves.toEqual([]);
    await expect(
      base.auditLog.count({ where: { companyId: companies[0], action: 'store.branch.update' } }),
    ).resolves.toBe(2);
  });

  it('refuses half a coordinate and another company’s branch', async () => {
    as(0);
    const input = {
      isVisible: true,
      address: null,
      phone: null,
      latitude: '-17.4',
      longitude: null,
      whatsapp: null,
      openingHours: null,
    };
    await expect(codeOf(web.saveBranch(branches['a'], input))).resolves.toBe('INCOMPLETE_COORDINATES');
    await expect(codeOf(web.saveBranch(branches['b'], { ...input, latitude: null }))).resolves.toBe(
      'NOT_FOUND',
    );
  });
});

describe('news', () => {
  const post = { title: 'Llegó stock', summary: 'Resumen', body: 'Texto', isPublished: false };

  it('keeps a draft private and dates the first publication', async () => {
    as(0);
    const draft = await web.createNews(post);
    expect(draft).toMatchObject({ slug: 'llego-stock', publishedAt: null });
    await expect(codeOf(visitors.post('llego-stock'))).resolves.toBe('NOT_FOUND');
    const published = await web.updateNews(draft.id, { ...post, isPublished: true });
    const hidden = await web.updateNews(draft.id, post);
    expect(hidden.publishedAt).toBe(published.publishedAt);
    await web.updateNews(draft.id, { ...post, isPublished: true });
    await expect(visitors.post('llego-stock')).resolves.toMatchObject({ body: 'Texto', hasVideo: false });
    as(1);
    await expect(visitors.news()).resolves.toEqual([]);
  });

  it('refuses a repeated address', async () => {
    as(0);
    await expect(codeOf(web.createNews(post))).resolves.toBe('DUPLICATE_SLUG');
  });
});

describe('banners and images', () => {
  const banner = { placement: 'NEWS' as const, title: 'Promo', isPublished: true };

  it('shows only published banners inside their dates', async () => {
    as(0);
    const day = 86_400_000;
    await web.createBanner(banner);
    await web.createBanner({ ...banner, title: 'Borrador', isPublished: false });
    await web.createBanner({
      ...banner,
      title: 'Futuro',
      startsAt: new Date(Date.now() + day).toISOString(),
    });
    await web.createBanner({ ...banner, title: 'Vencido', endsAt: new Date(Date.now() - day).toISOString() });
    const shown = await visitors.banners('NEWS');
    expect(shown.map((b) => b.title)).toEqual(['Promo']);
  });

  it('stores an uploaded image, serves it to its company only and deletes it with its banner', async () => {
    as(0);
    const { file } = await web.upload({ buffer: PNG });
    await expect(visitors.image(file)).resolves.toMatchObject({ type: 'image/png' });
    await expect(codeOf(visitors.image('logo_v1.png'))).resolves.toBe('FILE_NOT_FOUND');
    as(1);
    await expect(codeOf(visitors.image(file))).resolves.toBe('FILE_NOT_FOUND');
    as(0);
    const created = await web.createBanner({ ...banner, imageFile: file });
    await web.deleteBanner(created.id);
    await expect(codeOf(visitors.image(file))).resolves.toBe('FILE_NOT_FOUND');
  });

  it('refuses a file that is not an image', async () => {
    as(0);
    await expect(codeOf(web.upload({ buffer: Buffer.from('%PDF-1.4') }))).resolves.toBe(
      'UNSUPPORTED_FILE_TYPE',
    );
  });
});

describe('contact form', () => {
  const message = { name: 'Ana', email: 'ana@demo.test', message: 'Quiero un 6205, gracias.' };

  it('saves the message and queues the e-mail to the company', async () => {
    as(0);
    await visitors.contact(message);
    const [saved] = await web.messages();
    expect(saved).toMatchObject({ name: 'Ana', email: 'ana@demo.test' });
    const events = await base.outboxEvent.findMany({
      where: { companyId: companies[0], type: 'store.contact-message' },
    });
    expect(events).toHaveLength(1);
    expect(events[0].payload).toMatchObject({
      email: 'ventas@demo.test',
      replyEmail: 'ana@demo.test',
      messageId: saved.id,
    });
  });

  it('needs an e-mail or a phone to answer', async () => {
    as(0);
    await expect(codeOf(visitors.contact({ name: 'Ana', message: message.message }))).resolves.toBe(
      'CONTACT_REQUIRED',
    );
  });

  it('drops a message that filled the honeypot', async () => {
    as(1);
    await visitors.contact({ ...message, website: 'https://spam.test' });
    await expect(web.messages()).resolves.toEqual([]);
    await expect(base.outboxEvent.count({ where: { companyId: companies[1] } })).resolves.toBe(0);
  });
});

describe('input validation', () => {
  const errors = <T extends object>(type: new () => T, body: object) =>
    validateSync(plainToInstance(type, body), { whitelist: true, forbidNonWhitelisted: true }).map(
      (e) => e.property,
    );

  it('checks the contact form', () => {
    expect(
      errors(ContactDto, {
        name: 'Ana',
        email: '',
        phone: '+591 7000-0000',
        message: 'Mensaje suficientemente largo',
      }),
    ).toEqual([]);
    expect(errors(ContactDto, { name: ' ', email: 'no', message: 'corto' })).toEqual([
      'name',
      'email',
      'message',
    ]);
  });

  it('refuses unsafe links, foreign file names and non-YouTube videos', () => {
    expect(
      errors(SaveBannerDto, {
        placement: 'HOME',
        title: 'x',
        linkUrl: 'javascript:alert(1)',
        imageFile: '../x.png',
      }),
    ).toEqual(['imageFile', 'linkUrl']);
    expect(
      errors(SaveNewsDto, { title: 'x', summary: 'y', body: 'z', videoUrl: 'https://vimeo.com/1' }),
    ).toEqual(['videoUrl']);
  });
});
