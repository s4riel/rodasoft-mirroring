import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, RecordStatus } from '@prisma/client';
import {
  CONTENT_FILE_PATTERN,
  type BannerPlacement,
  type PublicBanner,
  type PublicBranch,
  type PublicNewsPost,
  type PublicNewsSummary,
} from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import type { AppClsStore } from '../../common/cls';
import { OutboxService } from '../../common/outbox/outbox.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { StorageService } from '../../common/storage/storage.service';
import type { ContactDto } from './site-content.dto';

const NEWS_LIMIT = 50;

const NEWS_SELECT = {
  slug: true,
  title: true,
  summary: true,
  imageFile: true,
  videoUrl: true,
  publishedAt: true,
  createdAt: true,
} as const;
type NewsRow = Prisma.StoreNewsPostGetPayload<{ select: typeof NEWS_SELECT }>;

const summaryOf = (row: NewsRow): PublicNewsSummary => ({
  slug: row.slug,
  title: row.title,
  summary: row.summary,
  imageFile: row.imageFile,
  hasVideo: !!row.videoUrl,
  publishedAt: (row.publishedAt ?? row.createdAt).toISOString(),
});

const IMAGE_TYPES: Record<string, string> = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

/** What anonymous visitors of the website read and send. Every select lists its fields. */
@Injectable()
export class PublicContentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly outbox: OutboxService,
    private readonly storage: StorageService,
  ) {}

  async branches(): Promise<PublicBranch[]> {
    const rows = await this.prisma.tenant.branch.findMany({
      where: { status: RecordStatus.ACTIVE, OR: [{ webProfile: null }, { webProfile: { isVisible: true } }] },
      select: {
        id: true,
        code: true,
        name: true,
        city: true,
        address: true,
        phone: true,
        latitude: true,
        longitude: true,
        webProfile: { select: { whatsapp: true, openingHours: true } },
      },
      orderBy: { code: 'asc' },
    });
    return rows.map(({ webProfile, latitude, longitude, ...branch }) => ({
      ...branch,
      whatsapp: webProfile?.whatsapp ?? null,
      openingHours: webProfile?.openingHours ?? null,
      latitude: latitude === null ? null : Number(latitude),
      longitude: longitude === null ? null : Number(longitude),
    }));
  }

  async banners(placement: BannerPlacement, now = new Date()): Promise<PublicBanner[]> {
    return this.prisma.tenant.storeBanner.findMany({
      where: {
        placement,
        isPublished: true,
        AND: [
          { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
          { OR: [{ endsAt: null }, { endsAt: { gt: now } }] },
        ],
      },
      select: { id: true, title: true, subtitle: true, imageFile: true, linkUrl: true, linkLabel: true },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }],
      take: 10,
    });
  }

  async news(): Promise<PublicNewsSummary[]> {
    const rows = await this.prisma.tenant.storeNewsPost.findMany({
      where: { isPublished: true },
      select: NEWS_SELECT,
      orderBy: { publishedAt: 'desc' },
      take: NEWS_LIMIT,
    });
    return rows.map(summaryOf);
  }

  async post(slug: string): Promise<PublicNewsPost> {
    const row = await this.prisma.tenant.storeNewsPost.findFirst({
      where: { slug, isPublished: true },
      select: { ...NEWS_SELECT, body: true },
    });
    if (!row) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Not found' });
    return { ...summaryOf(row), body: row.body, videoUrl: row.videoUrl };
  }

  async image(file: string): Promise<{ content: Buffer; type: string }> {
    const companyId = this.cls.get('companyId');
    const content =
      companyId && CONTENT_FILE_PATTERN.test(file)
        ? await this.storage.read(`${companyId}/photo/${file}`)
        : null;
    if (!content) throw new NotFoundException({ code: 'FILE_NOT_FOUND', message: 'File not found' });
    return { content, type: IMAGE_TYPES[file.slice(file.lastIndexOf('.') + 1)] };
  }

  /** Saves the message and queues the e-mail to the company in one transaction. A filled honeypot is dropped without telling the sender. */
  async contact(input: ContactDto): Promise<void> {
    if (input.website?.trim()) return;
    if (!input.email && !input.phone) {
      throw new BadRequestException({
        code: 'CONTACT_REQUIRED',
        message: 'An e-mail or a phone is needed to answer',
        details: [{ field: 'email' }],
      });
    }
    const companyId = this.cls.get('companyId') ?? '';
    const company = await this.prisma.company.findUniqueOrThrow({
      where: { id: companyId },
      select: { email: true },
    });
    await this.prisma.tenant.$transaction(async (tx) => {
      const row = await tx.storeContactMessage.create({
        data: {
          companyId,
          name: input.name,
          email: input.email ?? null,
          phone: input.phone ?? null,
          message: input.message,
        },
      });
      await this.outbox.publish(
        'store.contact-message',
        {
          messageId: row.id,
          email: company.email ?? '',
          name: input.name,
          replyEmail: input.email ?? '',
          phone: input.phone ?? '',
          message: input.message,
        },
        {
          tx: tx as unknown as Prisma.TransactionClient,
          companyId,
          idempotencyKey: `store.contact-message:${row.id}`,
        },
      );
    });
  }
}
