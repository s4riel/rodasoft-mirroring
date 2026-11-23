import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { ApportionmentPreview, ImportBranchOption, ImportFileDetail, ImportFileListResponse } from '@rodasoft/domain';
import { RequirePermissions } from '../../access/require-permissions.decorator';
import { purchasingErrors } from '../purchasing.errors';
import { purchasingValidationPipe } from '../purchasing-validation.pipe';
import { ImportCommandsService } from './import-commands.service';
import { ImportFilesService } from './import-files.service';
import { ApportionmentQueryDto, ImportCommandDto, ImportConfirmDto, ImportCostsDto, ListImportsQueryDto } from './imports.dto';

/** A malformed id is simply a file that does not exist. */
const importIdPipe = new ParseUUIDPipe({ exceptionFactory: () => purchasingErrors.importNotFound() });

/** CO-13 · the import files, CO-14 · a file, CO-15 · its costs, CO-16 · the apportionment and CO-17 · the confirmation (HU-COM-15, 16, 04, 17). */
@ApiTags('purchasing')
@ApiBearerAuth()
@Controller('purchasing/imports')
export class ImportsController {
  constructor(
    private readonly files: ImportFilesService,
    private readonly commands: ImportCommandsService,
  ) {}

  @Get()
  @RequirePermissions('purchasing.imports.view')
  list(@Query(purchasingValidationPipe) query: ListImportsQueryDto): Promise<ImportFileListResponse> {
    return this.files.list(query);
  }

  // fixed paths first: `branches` is not a file id
  /** The branches the user operates, for the branch of CO-16. */
  @Get('branches')
  @RequirePermissions('purchasing.imports.view')
  branches(): Promise<ImportBranchOption[]> {
    return this.files.branches();
  }

  @Get(':id')
  @RequirePermissions('purchasing.imports.view')
  detail(@Param('id', importIdPipe) id: string): Promise<ImportFileDetail> {
    return this.files.detail(id);
  }

  /** CO-16 · the preview of the apportionment: nothing is stored. */
  @Get(':id/apportionment')
  @RequirePermissions('purchasing.imports.manage')
  apportionment(@Param('id', importIdPipe) id: string, @Query(purchasingValidationPipe) query: ApportionmentQueryDto): Promise<ApportionmentPreview> {
    return this.files.apportionment(id, query);
  }

  @Post(':id/ship')
  @HttpCode(200)
  @RequirePermissions('purchasing.imports.manage')
  ship(@Param('id', importIdPipe) id: string, @Body(purchasingValidationPipe) body: ImportCommandDto): Promise<ImportFileDetail> {
    return this.commands.ship(id, body.expectedUpdatedAt);
  }

  @Post(':id/arrive')
  @HttpCode(200)
  @RequirePermissions('purchasing.imports.manage')
  arrive(@Param('id', importIdPipe) id: string, @Body(purchasingValidationPipe) body: ImportCommandDto): Promise<ImportFileDetail> {
    return this.commands.arrive(id, body.expectedUpdatedAt);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @RequirePermissions('purchasing.imports.manage')
  cancel(@Param('id', importIdPipe) id: string, @Body(purchasingValidationPipe) body: ImportCommandDto): Promise<ImportFileDetail> {
    return this.commands.cancel(id, body.expectedUpdatedAt);
  }

  /** CO-15 · saves the DUI, the customs agent, the rate and the expenses; saving twice leaves the same file. */
  @Put(':id/costs')
  @RequirePermissions('purchasing.imports.manage')
  saveCosts(@Param('id', importIdPipe) id: string, @Body(purchasingValidationPipe) body: ImportCostsDto): Promise<ImportFileDetail> {
    return this.commands.saveCosts(id, body);
  }

  /** CO-17 · apportions, closes the file and, if asked, revalues the average cost. It cannot be undone. */
  @Post(':id/confirm')
  @HttpCode(200)
  @RequirePermissions('purchasing.imports.manage')
  confirm(@Param('id', importIdPipe) id: string, @Body(purchasingValidationPipe) body: ImportConfirmDto): Promise<ImportFileDetail> {
    return this.commands.confirm(id, body);
  }
}
