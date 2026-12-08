import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiTags } from '@nestjs/swagger';
import {
  CUSTOMER_IMPORT_MAX_BYTES,
  type CrmCreditListItem,
  type CrmCustomerDetail,
  type CrmCustomerListResponse,
  type CustomerContactItem,
  type CustomerDocumentFile,
  type CustomerHistoryItem,
  type CustomerImportCommitResponse,
  type CustomerImportPreviewResponse,
  type CustomerOverview,
  type Page,
} from '@rodasoft/domain';
import type { Response } from 'express';
import { RequirePermissions } from '../../access/require-permissions.decorator';
import { UploadLimitInterceptor } from '../../inventory/uploads.controller';
import { ContactsService } from '../contacts/contacts.service';
import { CreditService } from '../credit/credit.service';
import { contactIdPipe, crmBodyPipe, crmFilterPipe, customerIdPipe, fileIdPipe } from '../crm-validation';
import { crmErrors } from '../crm.errors';
import { CrmCreditListQueryDto, CrmCustomerListQueryDto, PagedQueryDto, SaveContactDto, SaveCrmCustomerDto, SetCreditDto } from './crm-customers.dto';
import { CrmCustomersService } from './crm-customers.service';
import { CustomerDocumentsService, type StoredFile } from './customer-documents.service';
import { CustomerOverviewService } from './customer-overview.service';
import { CustomersExportService, type ExportedFile } from './customers-export.service';
import { CustomersImportService, type ImportFile } from './customers-import.service';

const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;
const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const importFile = (file: ImportFile | undefined): ImportFile => {
  if (!file) throw crmErrors.fileRequired();
  return file;
};

/** HU-CRM-01, 05, 06, 07, 08, 12 · Customers of the CRM: list, form, 360° view, contacts, files, credit and Excel import. */
@ApiTags('crm')
@ApiBearerAuth()
@Controller('crm')
export class CrmCustomersController {
  constructor(
    private readonly customers: CrmCustomersService,
    private readonly overview: CustomerOverviewService,
    private readonly contacts: ContactsService,
    private readonly documents: CustomerDocumentsService,
    private readonly credit: CreditService,
    private readonly exporter: CustomersExportService,
    private readonly importer: CustomersImportService,
  ) {}

  // ── Customers ──

  @Get('customers')
  @RequirePermissions('crm.customers.view')
  list(@Query(crmFilterPipe) query: CrmCustomerListQueryDto): Promise<CrmCustomerListResponse> {
    return this.customers.list(query);
  }

  @Get('customers/export')
  @RequirePermissions('crm.customers.view')
  async export(@Query(crmFilterPipe) query: CrmCustomerListQueryDto, @Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    return this.file(res, await this.exporter.exportCustomers(query));
  }

  @Get('customers/import/template')
  @RequirePermissions('crm.customers.import')
  @Header('Content-Type', XLSX_TYPE)
  @Header('Content-Disposition', 'attachment; filename="plantilla-clientes.xlsx"')
  async importTemplate(): Promise<StreamableFile> {
    return new StreamableFile(await this.importer.template());
  }

  @Post('customers/import/preview')
  @HttpCode(200)
  @ApiConsumes('multipart/form-data')
  @RequirePermissions('crm.customers.import')
  @UseInterceptors(UploadLimitInterceptor, FileInterceptor('file', { limits: { fileSize: CUSTOMER_IMPORT_MAX_BYTES, files: 1 } }))
  importPreview(@UploadedFile() file: ImportFile | undefined): Promise<CustomerImportPreviewResponse> {
    return this.importer.preview(importFile(file));
  }

  @Post('customers/import/commit')
  @HttpCode(200)
  @ApiConsumes('multipart/form-data')
  @RequirePermissions('crm.customers.import', 'crm.customers.manage')
  @UseInterceptors(UploadLimitInterceptor, FileInterceptor('file', { limits: { fileSize: CUSTOMER_IMPORT_MAX_BYTES, files: 1 } }))
  importCommit(@UploadedFile() file: ImportFile | undefined): Promise<CustomerImportCommitResponse> {
    return this.importer.commit(importFile(file));
  }

  @Post('customers/import/error-report')
  @HttpCode(200)
  @ApiConsumes('multipart/form-data')
  @RequirePermissions('crm.customers.import')
  @Header('Content-Type', XLSX_TYPE)
  @Header('Content-Disposition', 'attachment; filename="errores-importacion-clientes.xlsx"')
  @UseInterceptors(UploadLimitInterceptor, FileInterceptor('file', { limits: { fileSize: CUSTOMER_IMPORT_MAX_BYTES, files: 1 } }))
  async importErrorReport(@UploadedFile() file: ImportFile | undefined): Promise<StreamableFile> {
    return new StreamableFile(await this.importer.errorReport(importFile(file)));
  }

  @Get('customers/:id')
  @RequirePermissions('crm.customers.view')
  get(@Param('id', customerIdPipe) id: string): Promise<CrmCustomerDetail> {
    return this.customers.get(id);
  }

  @Post('customers')
  @RequirePermissions('crm.customers.manage')
  create(@Body(crmBodyPipe) body: SaveCrmCustomerDto): Promise<CrmCustomerDetail> {
    return this.customers.create(body);
  }

  @Patch('customers/:id')
  @RequirePermissions('crm.customers.manage')
  update(@Param('id', customerIdPipe) id: string, @Body(crmBodyPipe) body: SaveCrmCustomerDto): Promise<CrmCustomerDetail> {
    return this.customers.update(id, body);
  }

  @Post('customers/:id/deactivate')
  @HttpCode(200)
  @RequirePermissions('crm.customers.manage')
  deactivate(@Param('id', customerIdPipe) id: string): Promise<CrmCustomerDetail> {
    return this.customers.setStatus(id, 'INACTIVE');
  }

  @Post('customers/:id/reactivate')
  @HttpCode(200)
  @RequirePermissions('crm.customers.manage')
  reactivate(@Param('id', customerIdPipe) id: string): Promise<CrmCustomerDetail> {
    return this.customers.setStatus(id, 'ACTIVE');
  }

  // ── 360° ──

  @Get('customers/:id/overview')
  @RequirePermissions('crm.customers.view')
  overviewOf(@Param('id', customerIdPipe) id: string): Promise<CustomerOverview> {
    return this.overview.overview(id);
  }

  @Get('customers/:id/documents-history')
  @RequirePermissions('crm.customers.view')
  history(@Param('id', customerIdPipe) id: string, @Query(crmFilterPipe) query: PagedQueryDto): Promise<Page<CustomerHistoryItem>> {
    return this.overview.history(id, query);
  }

  // ── Files ──

  @Post('customers/:id/files')
  @HttpCode(201)
  @ApiConsumes('multipart/form-data')
  @RequirePermissions('crm.customers.manage')
  @UseInterceptors(UploadLimitInterceptor, FileInterceptor('file', { limits: { fileSize: MAX_DOCUMENT_BYTES, files: 1 } }))
  uploadFile(
    @Param('id', customerIdPipe) id: string,
    @UploadedFile() file: { buffer: Buffer; originalname?: string } | undefined,
    @Body('name') name?: string,
  ): Promise<CustomerDocumentFile> {
    return this.documents.upload(id, file, name);
  }

  @Get('customers/:id/files/:fileId')
  @RequirePermissions('crm.customers.view')
  async downloadFile(@Param('id', customerIdPipe) id: string, @Param('fileId', fileIdPipe) fileId: string, @Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    return this.stored(res, await this.documents.download(id, fileId));
  }

  @Delete('customers/:id/files/:fileId')
  @HttpCode(204)
  @RequirePermissions('crm.customers.manage')
  async removeFile(@Param('id', customerIdPipe) id: string, @Param('fileId', fileIdPipe) fileId: string): Promise<void> {
    await this.documents.remove(id, fileId);
  }

  // ── Contacts ──

  @Get('customers/:id/contacts')
  @RequirePermissions('crm.customers.view')
  listContacts(@Param('id', customerIdPipe) id: string): Promise<CustomerContactItem[]> {
    return this.contacts.list(id);
  }

  @Post('customers/:id/contacts')
  @RequirePermissions('crm.customers.manage')
  createContact(@Param('id', customerIdPipe) id: string, @Body(crmBodyPipe) body: SaveContactDto): Promise<CustomerContactItem> {
    return this.contacts.create(id, body);
  }

  @Patch('customers/:id/contacts/:contactId')
  @RequirePermissions('crm.customers.manage')
  updateContact(
    @Param('id', customerIdPipe) id: string,
    @Param('contactId', contactIdPipe) contactId: string,
    @Body(crmBodyPipe) body: SaveContactDto,
  ): Promise<CustomerContactItem> {
    return this.contacts.update(id, contactId, body);
  }

  @Post('customers/:id/contacts/:contactId/primary')
  @HttpCode(200)
  @RequirePermissions('crm.customers.manage')
  setPrimaryContact(@Param('id', customerIdPipe) id: string, @Param('contactId', contactIdPipe) contactId: string): Promise<CustomerContactItem> {
    return this.contacts.setPrimary(id, contactId);
  }

  @Delete('customers/:id/contacts/:contactId')
  @HttpCode(204)
  @RequirePermissions('crm.customers.manage')
  async removeContact(@Param('id', customerIdPipe) id: string, @Param('contactId', contactIdPipe) contactId: string): Promise<void> {
    await this.contacts.remove(id, contactId);
  }

  // ── Credit ──

  @Get('credits')
  @RequirePermissions('crm.customers.manage')
  credits(@Query(crmFilterPipe) query: CrmCreditListQueryDto): Promise<Page<CrmCreditListItem>> {
    return this.credit.list(query);
  }

  @Get('credits/export')
  @RequirePermissions('crm.customers.manage')
  async exportCredits(@Query(crmFilterPipe) query: CrmCreditListQueryDto, @Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    return this.file(res, await this.exporter.exportCredits(query));
  }

  @Patch('customers/:id/credit')
  @RequirePermissions('crm.credit.approve')
  setCredit(@Param('id', customerIdPipe) id: string, @Body(crmBodyPipe) body: SetCreditDto): Promise<CrmCustomerDetail> {
    return this.credit.set(id, body);
  }

  private file(res: Response, file: ExportedFile): StreamableFile {
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(file.filename)}"`);
    return new StreamableFile(file.content);
  }

  private stored(res: Response, file: StoredFile): StreamableFile {
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(file.filename)}"`);
    return new StreamableFile(file.content);
  }
}
