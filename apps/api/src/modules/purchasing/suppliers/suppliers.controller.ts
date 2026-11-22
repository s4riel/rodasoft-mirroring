import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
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
import type { SupplierCountryOption, SupplierDetail, SupplierDocumentItem, SupplierListResponse, SupplierNitCheck } from '@rodasoft/domain';
import type { Response } from 'express';
import { RequirePermissions } from '../../access/require-permissions.decorator';
import { UploadLimitInterceptor } from '../../inventory/uploads.controller';
import { purchasingValidationPipe, supplierDocumentIdPipe, supplierIdPipe } from '../purchasing-validation.pipe';
import { SupplierDocumentsService, type SupplierFile } from './supplier-documents.service';
import { ListSuppliersQueryDto, SupplierDocumentFieldsDto, SupplierWriteDto, VerifySupplierNitDto } from './suppliers.dto';
import { SuppliersExportService } from './suppliers-export.service';
import { SuppliersService } from './suppliers.service';

/** The documents a supplier file may hold at most is bounded by the largest upload of the kind. */
const MAX_PARSED_BYTES = 10 * 1024 * 1024;

/** CO-01 · the suppliers, CO-02 · a supplier file, CO-03 and CO-03b · the form (HU-COM-01, 07, 08). */
@ApiTags('purchasing')
@ApiBearerAuth()
@Controller('purchasing/suppliers')
export class SuppliersController {
  constructor(
    private readonly suppliers: SuppliersService,
    private readonly documents: SupplierDocumentsService,
    private readonly exporter: SuppliersExportService,
  ) {}

  @Get()
  @RequirePermissions('purchasing.suppliers.view')
  list(@Query(purchasingValidationPipe) query: ListSuppliersQueryDto): Promise<SupplierListResponse> {
    return this.suppliers.list(query);
  }

  // fixed paths first: `countries`, `export` and `verify-nit` are not supplier ids
  @Get('countries')
  @RequirePermissions('purchasing.suppliers.view')
  countries(): Promise<SupplierCountryOption[]> {
    return this.suppliers.countries();
  }

  @Get('export')
  @RequirePermissions('purchasing.suppliers.view')
  async export(@Query(purchasingValidationPipe) query: ListSuppliersQueryDto, @Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    return this.file(res, await this.exporter.export(query));
  }

  /** CO-03 · checks a NIT with the SIN while the form is filled, without saving anything. */
  @Post('verify-nit')
  @HttpCode(200)
  @RequirePermissions('purchasing.suppliers.manage')
  checkNit(@Body(purchasingValidationPipe) body: VerifySupplierNitDto): Promise<SupplierNitCheck> {
    return this.suppliers.checkNit(body.nit);
  }

  @Post()
  @RequirePermissions('purchasing.suppliers.manage')
  create(@Body(purchasingValidationPipe) body: SupplierWriteDto): Promise<SupplierDetail> {
    return this.suppliers.create(body);
  }

  @Get(':id')
  @RequirePermissions('purchasing.suppliers.view')
  detail(@Param('id', supplierIdPipe) id: string): Promise<SupplierDetail> {
    return this.suppliers.detail(id);
  }

  @Patch(':id')
  @RequirePermissions('purchasing.suppliers.manage')
  update(@Param('id', supplierIdPipe) id: string, @Body(purchasingValidationPipe) body: SupplierWriteDto): Promise<SupplierDetail> {
    return this.suppliers.update(id, body);
  }

  @Post(':id/verify-nit')
  @HttpCode(200)
  @RequirePermissions('purchasing.suppliers.manage')
  verifyNit(@Param('id', supplierIdPipe) id: string): Promise<SupplierDetail> {
    return this.suppliers.verifyNit(id);
  }

  @Post(':id/deactivate')
  @HttpCode(200)
  @RequirePermissions('purchasing.suppliers.manage')
  deactivate(@Param('id', supplierIdPipe) id: string): Promise<SupplierDetail> {
    return this.suppliers.deactivate(id);
  }

  @Post(':id/reactivate')
  @HttpCode(200)
  @RequirePermissions('purchasing.suppliers.manage')
  reactivate(@Param('id', supplierIdPipe) id: string): Promise<SupplierDetail> {
    return this.suppliers.reactivate(id);
  }

  /** Only a supplier without orders: otherwise `SUPPLIER_HAS_PURCHASES` and it is deactivated instead. */
  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('purchasing.suppliers.manage')
  async remove(@Param('id', supplierIdPipe) id: string): Promise<void> {
    await this.suppliers.remove(id);
  }

  @Post(':id/documents')
  @HttpCode(201)
  @ApiConsumes('multipart/form-data')
  @RequirePermissions('purchasing.suppliers.manage')
  @UseInterceptors(UploadLimitInterceptor, FileInterceptor('file', { limits: { fileSize: MAX_PARSED_BYTES, files: 1 } }))
  uploadDocument(
    @Param('id', supplierIdPipe) id: string,
    @UploadedFile() file: { buffer: Buffer; originalname?: string } | undefined,
    @Body(purchasingValidationPipe) fields: SupplierDocumentFieldsDto,
  ): Promise<SupplierDocumentItem> {
    if (!file) {
      throw new BadRequestException({ code: 'VALIDATION_FAILED', message: 'Invalid request', details: [{ field: 'file', code: 'FILE_REQUIRED' }] });
    }
    return this.documents.upload(id, file, fields);
  }

  @Get(':id/documents/:documentId/file')
  @RequirePermissions('purchasing.suppliers.view')
  async downloadDocument(
    @Param('id', supplierIdPipe) id: string,
    @Param('documentId', supplierDocumentIdPipe) documentId: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    return this.file(res, await this.documents.download(id, documentId));
  }

  @Delete(':id/documents/:documentId')
  @HttpCode(204)
  @RequirePermissions('purchasing.suppliers.manage')
  async removeDocument(@Param('id', supplierIdPipe) id: string, @Param('documentId', supplierDocumentIdPipe) documentId: string): Promise<void> {
    await this.documents.remove(id, documentId);
  }

  private file(res: Response, file: SupplierFile): StreamableFile {
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(file.filename)}"`);
    return new StreamableFile(file.content);
  }
}
