import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query, Res, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { ATTACHMENT_MAX_BYTES, type EntryAttachmentItem, type CursorPage, type EntryDetail, type EntryListItem, type EntryListResponse, type PartyOption } from '@rodasoft/domain';
import type { Response } from 'express';
import { RequirePermissions } from '../../access/require-permissions.decorator';
import { UploadLimitInterceptor } from '../../inventory/uploads.controller';
import { accountingBodyPipe, accountingFilterPipe, attachmentIdPipe, entryIdPipe } from '../accounting-validation';
import { EntryListQueryDto, ExportQueryDto, ReverseEntryDto, SaveEntryDto, VoidEntryDto } from './entries.dto';
import { EntriesService } from './entries.service';
import { EntryAttachmentsService } from './entry-attachments.service';
import { EntryPostingService } from './entry-posting.service';
import { JournalExportService } from './journal-export.service';

/** HU-CON-02, 10, 11, 12 · The journal book and the vouchers: manual drafts, posting, reversal, copy, void, attachments and the legal export. */
@ApiTags('accounting')
@ApiBearerAuth()
@Controller('accounting/entries')
export class EntriesController {
  constructor(
    private readonly entries: EntriesService,
    private readonly posting: EntryPostingService,
    private readonly attachments: EntryAttachmentsService,
    private readonly exporter: JournalExportService,
  ) {}

  @Get()
  @RequirePermissions('accounting.entries.view')
  list(@Query(accountingFilterPipe) query: EntryListQueryDto): Promise<EntryListResponse | CursorPage<EntryListItem>> {
    return this.entries.list(query);
  }

  @Get('parties')
  @RequirePermissions('accounting.entries.view')
  parties(@Query('q') q?: string): Promise<PartyOption[]> {
    return this.entries.parties(typeof q === 'string' ? q.slice(0, 100) : undefined);
  }

  @Get('export')
  @RequirePermissions('accounting.entries.view')
  async export(@Query(accountingFilterPipe) query: ExportQueryDto, @Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    const { format, ...filters } = query;
    const file = await this.exporter.export(filters, format);
    return this.file(res, file.filename, file.contentType, file.content);
  }

  @Get(':id')
  @RequirePermissions('accounting.entries.view')
  get(@Param('id', entryIdPipe) id: string): Promise<EntryDetail> {
    return this.entries.get(id);
  }

  @Post()
  @RequirePermissions('accounting.entries.create')
  create(@Body(accountingBodyPipe) body: SaveEntryDto): Promise<EntryDetail> {
    return this.entries.create(body);
  }

  @Patch(':id')
  @RequirePermissions('accounting.entries.create')
  update(@Param('id', entryIdPipe) id: string, @Body(accountingBodyPipe) body: SaveEntryDto): Promise<EntryDetail> {
    return this.entries.update(id, body);
  }

  @Post(':id/post')
  @HttpCode(200)
  @RequirePermissions('accounting.entries.post')
  post(@Param('id', entryIdPipe) id: string): Promise<EntryDetail> {
    return this.posting.post(id);
  }

  @Post(':id/reverse')
  @HttpCode(200)
  @RequirePermissions('accounting.entries.reverse')
  reverse(@Param('id', entryIdPipe) id: string, @Body(accountingBodyPipe) body: ReverseEntryDto): Promise<EntryDetail> {
    return this.posting.reverse(id, body);
  }

  @Post(':id/copy')
  @RequirePermissions('accounting.entries.create')
  copy(@Param('id', entryIdPipe) id: string): Promise<EntryDetail> {
    return this.entries.copy(id);
  }

  @Post(':id/void')
  @HttpCode(200)
  @RequirePermissions('accounting.entries.create')
  void(@Param('id', entryIdPipe) id: string, @Body(accountingBodyPipe) body: VoidEntryDto): Promise<EntryDetail> {
    return this.entries.void(id, body);
  }

  @Get(':id/attachments')
  @RequirePermissions('accounting.entries.view')
  listAttachments(@Param('id', entryIdPipe) id: string): Promise<EntryAttachmentItem[]> {
    return this.attachments.list(id);
  }

  @Post(':id/attachments')
  @ApiConsumes('multipart/form-data')
  @RequirePermissions('accounting.entries.create')
  @UseInterceptors(UploadLimitInterceptor, FileInterceptor('file', { limits: { fileSize: ATTACHMENT_MAX_BYTES + 1, files: 1 } }))
  upload(@Param('id', entryIdPipe) id: string, @UploadedFile() file: { buffer: Buffer; originalname?: string } | undefined): Promise<EntryAttachmentItem> {
    return this.attachments.upload(id, file);
  }

  @Get(':id/attachments/:fileId')
  @RequirePermissions('accounting.entries.view')
  async download(@Param('id', entryIdPipe) id: string, @Param('fileId', attachmentIdPipe) fileId: string, @Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    const file = await this.attachments.download(id, fileId);
    return this.file(res, file.filename, file.contentType, file.content);
  }

  @Delete(':id/attachments/:fileId')
  @HttpCode(204)
  @RequirePermissions('accounting.entries.create')
  async removeAttachment(@Param('id', entryIdPipe) id: string, @Param('fileId', attachmentIdPipe) fileId: string): Promise<void> {
    await this.attachments.remove(id, fileId);
  }

  private file(res: Response, filename: string, contentType: string, content: Buffer): StreamableFile {
    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(filename)}"`);
    return new StreamableFile(content);
  }
}
