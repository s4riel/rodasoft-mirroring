import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { checkUpload, UPLOAD_CONTENT_TYPE, type EntryAttachmentItem } from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import { AuditService } from '../../../common/audit/audit.service';
import type { AppClsStore } from '../../../common/cls';
import { PrismaService, type TenantTransaction } from '../../../common/prisma/prisma.service';
import { StorageService } from '../../../common/storage/storage.service';
import { accountingErrors } from '../accounting.errors';
import { lockEntry } from './entries.shared';

export interface StoredAttachment {
  filename: string;
  contentType: string;
  content: Buffer;
}

const asTx = (tx: TenantTransaction) => tx as unknown as Prisma.TransactionClient;
const NAME_MAX = 120;

/** The support of a manual voucher (HU-CON-10): PDF, JPG or PNG up to 10 MB, checked by the bytes. Files are added and removed while the entry is a draft. */
@Injectable()
export class EntryAttachmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
  ) {}

  async list(entryId: string): Promise<EntryAttachmentItem[]> {
    await this.requireEntry(entryId);
    const rows = await this.prisma.tenant.journalAttachment.findMany({ where: { entryId }, orderBy: { createdAt: 'asc' } });
    return rows.map(toItem);
  }

  async upload(entryId: string, file: { buffer: Buffer; originalname?: string } | undefined): Promise<EntryAttachmentItem> {
    if (!file) throw accountingErrors.attachmentTypeNotAllowed();
    const checked = checkUpload('journal-attachment', file.buffer);
    if ('rejection' in checked) throw checked.rejection === 'FILE_TOO_LARGE' ? accountingErrors.attachmentTooLarge() : accountingErrors.attachmentTypeNotAllowed();
    const companyId = this.cls.get('companyId') ?? '';
    await this.requireDraft(entryId, companyId);
    const key = await this.storage.save(companyId, 'journal-attachment', file.buffer, checked.type, entryId);
    const name = (file.originalname?.trim() || 'Adjunto').slice(0, NAME_MAX);
    try {
      const row = await this.prisma.tenant.$transaction(async (tx) => {
        // the entry may have been posted while the file was stored: it is read again under the lock
        const entry = await lockEntry(tx, companyId, entryId);
        if (entry.status !== 'DRAFT') throw accountingErrors.entryNotDraft();
        const created = await tx.journalAttachment.create({
          data: { companyId, entryId, fileKey: key, name, mimeType: UPLOAD_CONTENT_TYPE[checked.type], sizeBytes: file.buffer.byteLength, uploadedById: this.cls.get('userId') ?? '' },
        });
        await this.audit.log({ action: 'accounting.entry.attachment-add', entity: 'JournalEntry', entityId: entryId, after: { attachmentId: created.id, name } }, asTx(tx));
        return created;
      });
      return toItem(row);
    } catch (error) {
      await this.storage.remove(key);
      throw error;
    }
  }

  async remove(entryId: string, attachmentId: string): Promise<void> {
    const companyId = this.cls.get('companyId') ?? '';
    let removedKey: string | null = null;
    await this.prisma.tenant.$transaction(async (tx) => {
      const entry = await lockEntry(tx, companyId, entryId);
      if (entry.status !== 'DRAFT') throw accountingErrors.entryNotDraft();
      const row = await tx.journalAttachment.findFirst({ where: { id: attachmentId, entryId } });
      if (!row) throw accountingErrors.attachmentNotFound();
      removedKey = row.fileKey;
      await tx.journalAttachment.delete({ where: { id: row.id } });
      await this.audit.log({ action: 'accounting.entry.attachment-remove', entity: 'JournalEntry', entityId: entryId, before: { attachmentId, name: row.name } }, asTx(tx));
    });
    // after the commit: a failed delete leaves an orphan file, never a row that points to nothing
    if (removedKey) await this.storage.remove(removedKey);
  }

  async download(entryId: string, attachmentId: string): Promise<StoredAttachment> {
    await this.requireEntry(entryId);
    const row = await this.prisma.tenant.journalAttachment.findFirst({ where: { id: attachmentId, entryId } });
    if (!row) throw accountingErrors.attachmentNotFound();
    const content = await this.storage.read(row.fileKey);
    if (!content) throw new NotFoundException({ code: 'FILE_NOT_FOUND', message: 'File not found' });
    return { filename: row.name, contentType: row.mimeType, content };
  }

  private async requireEntry(entryId: string): Promise<void> {
    if ((await this.prisma.tenant.journalEntry.count({ where: { id: entryId } })) === 0) throw accountingErrors.entryNotFound();
  }

  private async requireDraft(entryId: string, companyId: string): Promise<void> {
    const entry = await this.prisma.tenant.journalEntry.findFirst({ where: { id: entryId, companyId }, select: { status: true } });
    if (!entry) throw accountingErrors.entryNotFound();
    if (entry.status !== 'DRAFT') throw accountingErrors.entryNotDraft();
  }
}

const toItem = (row: { id: string; name: string; mimeType: string; sizeBytes: number; createdAt: Date }): EntryAttachmentItem => ({
  id: row.id,
  name: row.name,
  mimeType: row.mimeType,
  sizeBytes: row.sizeBytes,
  uploadedAt: row.createdAt.toISOString(),
});
