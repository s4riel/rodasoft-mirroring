import { Body, Controller, Get, HttpCode, Post, Put, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { TRANSFER_FILE_MAX_BYTES, PARTY_TYPES, type OpeningEntryResponse, type OpeningImportSummary, type OpeningLineInput, type SaveOpeningEntryInput } from '@rodasoft/domain';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsOptional, IsUUID, Matches, ValidateIf, ValidateNested } from 'class-validator';
import { RequireAnyPermission, RequirePermissions } from '../../access/require-permissions.decorator';
import { UploadLimitInterceptor } from '../../inventory/uploads.controller';
import { accountingBodyPipe, accountingFilterPipe, toBoolean } from '../accounting-validation';
import { OpeningEntryService } from './opening-entry.service';

const AMOUNT = /^\d{1,12}(\.\d{1,2})?$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

class OpeningLineDto implements OpeningLineInput {
  @ApiProperty()
  @IsUUID()
  accountId!: string;

  @ApiProperty()
  @Matches(AMOUNT)
  debit!: string;

  @ApiProperty()
  @Matches(AMOUNT)
  credit!: string;

  @ApiPropertyOptional({ enum: PARTY_TYPES, nullable: true })
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsIn(PARTY_TYPES)
  partyType?: (typeof PARTY_TYPES)[number] | null;

  @ApiPropertyOptional({ nullable: true })
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsUUID()
  partyId?: string | null;
}

class SaveOpeningDto implements SaveOpeningEntryInput {
  @ApiProperty({ example: '2026-12-01' })
  @Matches(DAY)
  date!: string;

  @ApiProperty({ type: [OpeningLineDto] })
  @IsArray()
  @ArrayMaxSize(2000)
  @ValidateNested({ each: true })
  @Type(() => OpeningLineDto)
  lines!: OpeningLineDto[];
}

class OpeningImportQueryDto {
  /** Defaults to a dry run: writing the draft is always asked for explicitly. */
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  dryRun?: boolean;

  @IsOptional()
  @Matches(DAY)
  date?: string;
}

/** HU-CON-13 · The opening entry: balances at the go-live date, typed or imported from Excel. */
@ApiTags('accounting')
@ApiBearerAuth()
@Controller('accounting/opening-entry')
export class OpeningEntryController {
  constructor(private readonly opening: OpeningEntryService) {}

  @Get()
  @RequireAnyPermission('accounting.entries.view', 'accounting.entries.create')
  get(): Promise<OpeningEntryResponse> {
    return this.opening.get();
  }

  @Put()
  @RequirePermissions('accounting.entries.create')
  save(@Body(accountingBodyPipe) body: SaveOpeningDto): Promise<OpeningEntryResponse> {
    return this.opening.save(body);
  }

  @Post('import')
  @HttpCode(200)
  @ApiConsumes('multipart/form-data')
  @RequirePermissions('accounting.entries.create')
  @UseInterceptors(UploadLimitInterceptor, FileInterceptor('file', { limits: { fileSize: TRANSFER_FILE_MAX_BYTES, files: 1 } }))
  import(
    @UploadedFile() file: { buffer: Buffer; size: number; originalname: string } | undefined,
    @Query(accountingFilterPipe) query: OpeningImportQueryDto,
  ): Promise<OpeningImportSummary> {
    return this.opening.importFile(file, { dryRun: query.dryRun !== false, date: query.date });
  }

  @Post('post')
  @HttpCode(200)
  @RequirePermissions('accounting.entries.post')
  post(): Promise<OpeningEntryResponse> {
    return this.opening.post();
  }
}
