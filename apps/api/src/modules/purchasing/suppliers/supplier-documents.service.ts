import { Injectable, NotFoundException, PayloadTooLargeException, UnsupportedMediaTypeException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { checkUpload, UPLOAD_CONTENT_TYPE, type SupplierDocumentItem, type SupplierDocumentKind, type UploadType } from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import { AuditService } from '../../../common/audit/audit.service';
import type { AppClsStore } from '../../../common/cls';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { StorageService } from '../../../common/storage/storage.service';
import { purchasingErrors } from '../purchasing.errors';

export interface SupplierFile {
  filename: string;
  contentType: string;
  content: Buffer;
}

/** The extension of a stored key tells its type back. */
const TYPE_OF_EXTENSION: Record<string, UploadType> = { jpg: 'jpeg', png: 'png', webp: 'webp', pdf: 'pdf' };

/**
 * The documents attached to a supplier (HU-COM-08): a contract or any file. The type is checked by the bytes, never by the name the
 * browser declared. The file is stored under the supplier code; the row keeps the key, the name and the size.
 */
@Injectable()
export class SupplierDocumentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
  ) {}

  async upload(supplierId: string, file: { buffer: Buffer; originalname?: string }, fields: { kind: SupplierDocumentKind; name?: string }): Promise<SupplierDocumentItem> {
    const companyId = this.cls.get('companyId') ?? '';
    const userId = this.cls.get('userId') ?? '';
    const supplier = await this.prisma.tenant.supplier.findFirst({ where: { id: supplierId }, select: { id: true, code: true } });
    if (!supplier) throw purchasingErrors.supplierNotFound();

    const checked = checkUpload('supplier-document', file.buffer);
    if ('rejection' in checked) {
      if (checked.rejection === 'FILE_TOO_LARGE') throw new PayloadTooLargeException({ code: 'FILE_TOO_LARGE', message: 'The file is larger than the limit for this kind' });
      throw new UnsupportedMediaTypeException({ code: 'UNSUPPORTED_FILE_TYPE', message: 'The file type is not accepted for this kind' });
    }
    const key = await this.storage.save(companyId, 'supplier-document', file.buffer, checked.type, supplier.code);
    const name = (fields.name?.trim() || file.originalname?.trim() || 'Documento').slice(0, 120);

    const row = await this.prisma.tenant.$transaction(async (tx) => {
      const created = await tx.supplierDocument.create({
        data: { companyId, supplierId, kind: fields.kind, name, fileKey: key, sizeBytes: file.buffer.byteLength, uploadedById: userId },
      });
      await this.audit.log(
        { action: 'purchasing.supplier.document-add', entity: 'Supplier', entityId: supplierId, after: { documentId: created.id, kind: fields.kind, name } },
        tx as unknown as Prisma.TransactionClient,
      );
      return created;
    });
    return { id: row.id, kind: row.kind, name: row.name, sizeBytes: row.sizeBytes, uploadedAt: row.createdAt.toISOString() };
  }

  async remove(supplierId: string, documentId: string): Promise<void> {
    await this.prisma.tenant.$transaction(async (tx) => {
      const document = await tx.supplierDocument.findFirst({ where: { id: documentId, supplierId }, select: { id: true, name: true, kind: true } });
      if (!document) throw purchasingErrors.documentNotFound();
      await tx.supplierDocument.delete({ where: { id: document.id } });
      await this.audit.log(
        { action: 'purchasing.supplier.document-remove', entity: 'Supplier', entityId: supplierId, before: { documentId, kind: document.kind, name: document.name } },
        tx as unknown as Prisma.TransactionClient,
      );
    });
  }

  async download(supplierId: string, documentId: string): Promise<SupplierFile> {
    const document = await this.prisma.tenant.supplierDocument.findFirst({ where: { id: documentId, supplierId } });
    if (!document) throw purchasingErrors.documentNotFound();
    const content = await this.storage.read(document.fileKey);
    if (!content) throw new NotFoundException({ code: 'FILE_NOT_FOUND', message: 'File not found' });
    const type = TYPE_OF_EXTENSION[document.fileKey.slice(document.fileKey.lastIndexOf('.') + 1)] ?? 'pdf';
    return { filename: document.name, contentType: UPLOAD_CONTENT_TYPE[type], content };
  }
}
