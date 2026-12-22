import {
  BadRequestException,
  Injectable,
  NotFoundException,
  PayloadTooLargeException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  checkUpload,
  slugify,
  type BannerItem,
  type BranchWebItem,
  type ContactMessageItem,
  type NewsItem,
  type SaveBannerInput,
  type SaveBranchWebInput,
  type SaveNewsInput,
} from '@rodasoft/domain';
import { randomUUID } from 'node:crypto';
import { ClsService } from 'nestjs-cls';
import { AuditService } from '../../common/audit/audit.service';
import type { AppClsStore } from '../../common/cls';
import { PrismaService } from '../../common/prisma/prisma.service';
import { StorageService } from '../../common/storage/storage.service';
import { isUniqueViolation } from '../settings/settings-validation';

type BannerRow = Prisma.StoreBannerGetPayload<object>;
type NewsRow = Prisma.StoreNewsPostGetPayload<object>;

const BRANCH_SELECT = {
  id: true,
  code: true,
  name: true,
  city: true,
  address: true,
  phone: true,
  latitude: true,
  longitude: true,
  webProfile: true,
} as const;
type BranchRow = Prisma.BranchGetPayload<{ select: typeof BRANCH_SELECT }>;

const presentBanner = (row: BannerRow): BannerItem => ({
  id: row.id,
  placement: row.placement,
  title: row.title,
  subtitle: row.subtitle,
  imageFile: row.imageFile,
  linkUrl: row.linkUrl,
  linkLabel: row.linkLabel,
  sortOrder: row.sortOrder,
  isPublished: row.isPublished,
  startsAt: row.startsAt?.toISOString() ?? null,
  endsAt: row.endsAt?.toISOString() ?? null,
  updatedAt: row.updatedAt.toISOString(),
});

const presentNews = (row: NewsRow): NewsItem => ({
  id: row.id,
  slug: row.slug,
  title: row.title,
  summary: row.summary,
  body: row.body,
  imageFile: row.imageFile,
  videoUrl: row.videoUrl,
  isPublished: row.isPublished,
  publishedAt: row.publishedAt?.toISOString() ?? null,
  updatedAt: row.updatedAt.toISOString(),
});

const presentBranch = (row: BranchRow): BranchWebItem => ({
  branchId: row.id,
  code: row.code,
  name: row.name,
  city: row.city,
  address: row.address,
  phone: row.phone,
  latitude: row.latitude?.toString() ?? null,
  longitude: row.longitude?.toString() ?? null,
  isVisible: row.webProfile?.isVisible ?? true,
  whatsapp: row.webProfile?.whatsapp ?? null,
  openingHours: row.webProfile?.openingHours ?? null,
});

const notFound = () => new NotFoundException({ code: 'NOT_FOUND', message: 'Not found' });
const invalid = (field: string, code: string, message: string) =>
  new BadRequestException({ code, message, details: [{ field }] });
const duplicateSlug = () => invalid('slug', 'DUPLICATE_SLUG', 'Another news post already uses this address');

/** The content editor of the ERP (HU-TIE-04). Every change is audited in its own transaction. */
@Injectable()
export class WebContentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
  ) {}

  private get companyId(): string {
    return this.cls.get('companyId') ?? '';
  }

  // ── Images ──

  async upload(file: { buffer: Buffer } | undefined): Promise<{ file: string }> {
    if (!file?.buffer?.length) throw invalid('file', 'FILE_REQUIRED', 'A file is required');
    const checked = checkUpload('photo', file.buffer);
    if ('rejection' in checked) {
      if (checked.rejection === 'FILE_TOO_LARGE')
        throw new PayloadTooLargeException({
          code: 'FILE_TOO_LARGE',
          message: 'The file is larger than the limit',
        });
      throw new UnsupportedMediaTypeException({
        code: 'UNSUPPORTED_FILE_TYPE',
        message: 'The file type is not accepted',
      });
    }
    // a fresh name per upload: it is served publicly and cached for a long time
    const key = await this.storage.save(
      this.companyId,
      'photo',
      file.buffer,
      checked.type,
      `web-${randomUUID().slice(0, 13)}`,
    );
    return { file: key.slice(key.lastIndexOf('/') + 1) };
  }

  /** Deletes a replaced or deleted image once no banner nor post points to it. */
  private async dropImage(file: string | null): Promise<void> {
    if (!file) return;
    const [banners, posts] = await Promise.all([
      this.prisma.tenant.storeBanner.count({ where: { imageFile: file } }),
      this.prisma.tenant.storeNewsPost.count({ where: { imageFile: file } }),
    ]);
    if (banners + posts === 0) await this.storage.remove(`${this.companyId}/photo/${file}`);
  }

  // ── Banners ──

  async banners(): Promise<BannerItem[]> {
    const rows = await this.prisma.tenant.storeBanner.findMany({
      orderBy: [{ placement: 'asc' }, { sortOrder: 'asc' }, { createdAt: 'desc' }],
    });
    return rows.map(presentBanner);
  }

  private bannerData(input: SaveBannerInput) {
    const startsAt = input.startsAt ? new Date(input.startsAt) : null;
    const endsAt = input.endsAt ? new Date(input.endsAt) : null;
    if (startsAt && endsAt && endsAt <= startsAt)
      throw invalid('endsAt', 'INVALID_DATE_RANGE', 'The end date must be after the start date');
    return {
      placement: input.placement,
      title: input.title,
      subtitle: input.subtitle ?? null,
      imageFile: input.imageFile ?? null,
      linkUrl: input.linkUrl ?? null,
      linkLabel: input.linkLabel ?? null,
      sortOrder: input.sortOrder ?? 0,
      isPublished: input.isPublished ?? false,
      startsAt,
      endsAt,
    };
  }

  async createBanner(input: SaveBannerInput): Promise<BannerItem> {
    const data = this.bannerData(input);
    return this.prisma.tenant.$transaction(async (tx) => {
      const row = await tx.storeBanner.create({ data: { ...data, companyId: this.companyId } });
      await this.audit.log(
        { action: 'store.banner.create', entity: 'StoreBanner', entityId: row.id, after: presentBanner(row) },
        tx as unknown as Prisma.TransactionClient,
      );
      return presentBanner(row);
    });
  }

  async updateBanner(id: string, input: SaveBannerInput): Promise<BannerItem> {
    const data = this.bannerData(input);
    const { row, previous } = await this.prisma.tenant.$transaction(async (tx) => {
      const current = await tx.storeBanner.findFirst({ where: { id } });
      if (!current) throw notFound();
      const updated = await tx.storeBanner.update({ where: { id }, data });
      await this.audit.log(
        {
          action: 'store.banner.update',
          entity: 'StoreBanner',
          entityId: id,
          before: presentBanner(current),
          after: presentBanner(updated),
        },
        tx as unknown as Prisma.TransactionClient,
      );
      return { row: updated, previous: current.imageFile };
    });
    if (previous !== row.imageFile) await this.dropImage(previous);
    return presentBanner(row);
  }

  async deleteBanner(id: string): Promise<void> {
    const image = await this.prisma.tenant.$transaction(async (tx) => {
      const current = await tx.storeBanner.findFirst({ where: { id } });
      if (!current) throw notFound();
      await tx.storeBanner.delete({ where: { id } });
      await this.audit.log(
        {
          action: 'store.banner.delete',
          entity: 'StoreBanner',
          entityId: id,
          before: presentBanner(current),
        },
        tx as unknown as Prisma.TransactionClient,
      );
      return current.imageFile;
    });
    await this.dropImage(image);
  }

  // ── News ──

  async news(): Promise<NewsItem[]> {
    const rows = await this.prisma.tenant.storeNewsPost.findMany({ orderBy: { createdAt: 'desc' } });
    return rows.map(presentNews);
  }

  private newsData(input: SaveNewsInput, publishedAt: Date | null) {
    const slug = slugify(input.slug || input.title);
    if (!slug) throw invalid('slug', 'INVALID_SLUG', 'The address needs letters or numbers');
    const isPublished = input.isPublished ?? false;
    return {
      slug,
      title: input.title,
      summary: input.summary,
      body: input.body,
      imageFile: input.imageFile ?? null,
      videoUrl: input.videoUrl ?? null,
      isPublished,
      // the first publication dates the post; hiding and showing it again keeps that date
      publishedAt: publishedAt ?? (isPublished ? new Date() : null),
    };
  }

  async createNews(input: SaveNewsInput): Promise<NewsItem> {
    const data = this.newsData(input, null);
    try {
      return await this.prisma.tenant.$transaction(async (tx) => {
        const row = await tx.storeNewsPost.create({ data: { ...data, companyId: this.companyId } });
        await this.audit.log(
          { action: 'store.news.create', entity: 'StoreNewsPost', entityId: row.id, after: presentNews(row) },
          tx as unknown as Prisma.TransactionClient,
        );
        return presentNews(row);
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw duplicateSlug();
      throw error;
    }
  }

  async updateNews(id: string, input: SaveNewsInput): Promise<NewsItem> {
    try {
      const { row, previous } = await this.prisma.tenant.$transaction(async (tx) => {
        const current = await tx.storeNewsPost.findFirst({ where: { id } });
        if (!current) throw notFound();
        const updated = await tx.storeNewsPost.update({
          where: { id },
          data: this.newsData(input, current.publishedAt),
        });
        await this.audit.log(
          {
            action: 'store.news.update',
            entity: 'StoreNewsPost',
            entityId: id,
            before: presentNews(current),
            after: presentNews(updated),
          },
          tx as unknown as Prisma.TransactionClient,
        );
        return { row: updated, previous: current.imageFile };
      });
      if (previous !== row.imageFile) await this.dropImage(previous);
      return presentNews(row);
    } catch (error) {
      if (isUniqueViolation(error)) throw duplicateSlug();
      throw error;
    }
  }

  async deleteNews(id: string): Promise<void> {
    const image = await this.prisma.tenant.$transaction(async (tx) => {
      const current = await tx.storeNewsPost.findFirst({ where: { id } });
      if (!current) throw notFound();
      await tx.storeNewsPost.delete({ where: { id } });
      await this.audit.log(
        { action: 'store.news.delete', entity: 'StoreNewsPost', entityId: id, before: presentNews(current) },
        tx as unknown as Prisma.TransactionClient,
      );
      return current.imageFile;
    });
    await this.dropImage(image);
  }

  // ── Branches ──

  async branches(): Promise<BranchWebItem[]> {
    const rows = await this.prisma.tenant.branch.findMany({
      where: { status: 'ACTIVE' },
      select: BRANCH_SELECT,
      orderBy: { code: 'asc' },
    });
    return rows.map(presentBranch);
  }

  async saveBranch(branchId: string, input: SaveBranchWebInput): Promise<BranchWebItem> {
    if ((input.latitude === null) !== (input.longitude === null))
      throw invalid('latitude', 'INCOMPLETE_COORDINATES', 'Latitude and longitude go together');
    if (
      input.latitude !== null &&
      (Math.abs(Number(input.latitude)) > 90 || Math.abs(Number(input.longitude)) > 180)
    ) {
      throw invalid('latitude', 'INVALID_COORDINATES', 'The coordinates are out of range');
    }
    const companyId = this.companyId;
    return this.prisma.tenant.$transaction(async (tx) => {
      const current = await tx.branch.findFirst({ where: { id: branchId }, select: BRANCH_SELECT });
      if (!current) throw notFound();
      const profile = {
        isVisible: input.isVisible,
        whatsapp: input.whatsapp,
        openingHours: input.openingHours,
      };
      await tx.branch.update({
        where: { id: branchId },
        data: {
          address: input.address,
          phone: input.phone,
          latitude: input.latitude,
          longitude: input.longitude,
        },
      });
      await tx.storeBranchProfile.upsert({
        where: { branchId },
        create: { ...profile, companyId, branchId },
        update: profile,
      });
      const row = await tx.branch.findFirstOrThrow({ where: { id: branchId }, select: BRANCH_SELECT });
      await this.audit.log(
        {
          action: 'store.branch.update',
          entity: 'StoreBranchProfile',
          entityId: branchId,
          before: presentBranch(current),
          after: presentBranch(row),
        },
        tx as unknown as Prisma.TransactionClient,
      );
      return presentBranch(row);
    });
  }

  // ── Contact messages ──

  async messages(): Promise<ContactMessageItem[]> {
    const rows = await this.prisma.tenant.storeContactMessage.findMany({
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      email: row.email,
      phone: row.phone,
      message: row.message,
      createdAt: row.createdAt.toISOString(),
    }));
  }
}
