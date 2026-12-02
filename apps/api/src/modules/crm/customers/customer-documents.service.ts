import {
  Injectable,
  NotFoundException,
  PayloadTooLargeException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  checkUpload,
  UPLOAD_CONTENT_TYPE,
  type CustomerDocumentFile,
  type UploadType,
} from '@rodasoft/domain';
import { ClsService } from 'nestjs-cls';
import { AuditService } from '../../../common/audit/audit.service';
import type { AppClsStore } from '../../../common/cls';
import { PrismaService } from '../../../common/prisma/prisma.service';
import { StorageService } from '../../../common/storage/storage.service';
import { crmErrors } from '../crm.errors';
import { CrmCustomersService } from './crm-customers.service';

export interface StoredFile {
  filename: string;
  contentType: string;
  content: Buffer;
}

const TYPE_OF_EXTENSION: Record<string, UploadType> = { jpg: 'jpeg', png: 'png', webp: 'webp', pdf: 'pdf' };

/**
 * The files attached to a customer (HU-CRM-08, "Documentos"): upload, download and remove. The type is checked by the bytes, never by the name
 * the browser declared; the file is stored under the customer code.
 */
@Injectable()
export class CustomerDocumentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cls: ClsService<AppClsStore>,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
    private readonly customers: CrmCustomersService,
  ) {}

  async upload(
    customerId: string,
    file: { buffer: Buffer; originalname?: string } | undefined,
    name?: string,
  ): Promise<CustomerDocumentFile> {
    if (!file) throw crmErrors.fileRequired();
    const customer = await this.customers.requireVisible(customerId);
    const checked = checkUpload('customer-document', file.buffer);
    if ('rejection' in checked) {
      if (checked.rejection === 'FILE_TOO_LARGE')
        throw new PayloadTooLargeException({
          code: 'FILE_TOO_LARGE',
          message: 'The file is larger than the limit for this kind',
        });
      throw new UnsupportedMediaTypeException({
        code: 'UNSUPPORTED_FILE_TYPE',
        message: 'The file type is not accepted for this kind',
      });
    }
    const companyId = this.cls.get('companyId') ?? '';
    const key = await this.storage.save(
      companyId,
      'customer-document',
      file.buffer,
      checked.type,
      customer.code,
    );
    const label = (name?.trim() || file.originalname?.trim() || 'Documento').slice(0, 120);
    const row = await this.prisma.tenant
      .$transaction(async (tx) => {
        const created = await tx.customerDocument.create({
          data: {
            companyId,
            customerId,
            name: label,
            fileKey: key,
            sizeBytes: file.buffer.byteLength,
            uploadedById: this.cls.get('userId') ?? '',
          },
        });
        await this.audit.log(
          {
            action: 'crm.customer.document-add',
            entity: 'Customer',
            entityId: customerId,
            after: { documentId: created.id, name: label },
          },
          tx as unknown as Prisma.TransactionClient,
        );
        return created;
      })
      .catch(async (error: unknown) => {
        await this.storage.remove(key);
        throw error;
      });
    return { id: row.id, name: row.name, sizeBytes: row.sizeBytes, uploadedAt: row.createdAt.toISOString() };
  }

  async remove(customerId: string, documentId: string): Promise<void> {
    await this.customers.requireVisible(customerId);
    let removedKey: string | null = null;
    await this.prisma.tenant.$transaction(async (tx) => {
      const document = await tx.customerDocument.findFirst({
        where: { id: documentId, customerId },
        select: { id: true, name: true, fileKey: true },
      });
      if (!document) throw notFound();
      removedKey = document.fileKey;
      await tx.customerDocument.delete({ where: { id: document.id } });
      await this.audit.log(
        {
          action: 'crm.customer.document-remove',
          entity: 'Customer',
          entityId: customerId,
          before: { documentId, name: document.name },
        },
        tx as unknown as Prisma.TransactionClient,
      );
    });
    // after the commit: a failed delete leaves an orphan file, never a row that points to nothing
    if (removedKey) await this.storage.remove(removedKey);
  }

  async download(customerId: string, documentId: string): Promise<StoredFile> {
    await this.customers.requireVisible(customerId);
    const document = await this.prisma.tenant.customerDocument.findFirst({
      where: { id: documentId, customerId },
    });
    if (!document) throw notFound();
    const content = await this.storage.read(document.fileKey);
    if (!content) throw new NotFoundException({ code: 'FILE_NOT_FOUND', message: 'File not found' });
    const type = TYPE_OF_EXTENSION[document.fileKey.slice(document.fileKey.lastIndexOf('.') + 1)] ?? 'pdf';
    return { filename: document.name, contentType: UPLOAD_CONTENT_TYPE[type], content };
  }
}

const notFound = () =>
  new NotFoundException({ code: 'CUSTOMER_DOCUMENT_NOT_FOUND', message: 'Document not found' });
