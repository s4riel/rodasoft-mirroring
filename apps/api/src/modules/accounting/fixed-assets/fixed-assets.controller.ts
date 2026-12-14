import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type {
  AssetCategoriesResponse,
  AssetCategoryRow,
  DepreciationPreviewResponse,
  DepreciationRunRow,
  DepreciationRunsResponse,
  FixedAssetDetail,
  FixedAssetFormContext,
  FixedAssetsResponse,
} from '@rodasoft/domain';
import { RequirePermissions } from '../../access/require-permissions.decorator';
import { accountingBodyPipe, accountingFilterPipe } from '../accounting-validation';
import { accountingErrors } from '../accounting.errors';
import { AssetCategoriesService } from './asset-categories.service';
import { DepreciationRunsService } from './depreciation-runs.service';
import {
  AssetCategoriesQueryDto,
  AssetCategoryDto,
  AssetDisposalDto,
  DepreciationPeriodQueryDto,
  DepreciationRunCancelDto,
  DepreciationRunDto,
  FixedAssetDto,
  FixedAssetUpdateDto,
  FixedAssetsQueryDto,
} from './fixed-assets.dto';
import { FixedAssetsService } from './fixed-assets.service';

const categoryIdPipe = new ParseUUIDPipe({ exceptionFactory: () => accountingErrors.assetCategoryNotFound() });
const assetIdPipe = new ParseUUIDPipe({ exceptionFactory: () => accountingErrors.assetNotFound() });
const runIdPipe = new ParseUUIDPipe({ exceptionFactory: () => accountingErrors.runNotFound() });

/** HU-CON-29, 30 · Fixed assets, their categories and the monthly depreciation. Reading needs `accounting.assets.view`; every write needs `accounting.assets.manage`. */
@ApiTags('accounting')
@ApiBearerAuth()
@Controller('accounting')
export class FixedAssetsController {
  constructor(
    private readonly categories: AssetCategoriesService,
    private readonly assets: FixedAssetsService,
    private readonly runs: DepreciationRunsService,
  ) {}

  // ── Categories ──

  @Get('asset-categories')
  @RequirePermissions('accounting.assets.view')
  listCategories(@Query(accountingFilterPipe) query: AssetCategoriesQueryDto): Promise<AssetCategoriesResponse> {
    return this.categories.list(query.includeInactive);
  }

  @Post('asset-categories')
  @RequirePermissions('accounting.assets.manage')
  createCategory(@Body(accountingBodyPipe) body: AssetCategoryDto): Promise<AssetCategoryRow> {
    return this.categories.create(body);
  }

  @Get('asset-categories/:id')
  @RequirePermissions('accounting.assets.view')
  getCategory(@Param('id', categoryIdPipe) id: string): Promise<AssetCategoryRow> {
    return this.categories.detail(id);
  }

  @Patch('asset-categories/:id')
  @RequirePermissions('accounting.assets.manage')
  updateCategory(@Param('id', categoryIdPipe) id: string, @Body(accountingBodyPipe) body: AssetCategoryDto): Promise<AssetCategoryRow> {
    return this.categories.update(id, body);
  }

  // ── Assets ──

  @Get('fixed-assets')
  @RequirePermissions('accounting.assets.view')
  listAssets(@Query(accountingFilterPipe) query: FixedAssetsQueryDto): Promise<FixedAssetsResponse> {
    return this.assets.list(query);
  }

  @Get('fixed-assets/form-context')
  @RequirePermissions('accounting.assets.view')
  formContext(): Promise<FixedAssetFormContext> {
    return this.assets.formContext();
  }

  @Post('fixed-assets')
  @RequirePermissions('accounting.assets.manage')
  createAsset(@Body(accountingBodyPipe) body: FixedAssetDto): Promise<FixedAssetDetail> {
    return this.assets.create(body);
  }

  @Get('fixed-assets/:id')
  @RequirePermissions('accounting.assets.view')
  getAsset(@Param('id', assetIdPipe) id: string): Promise<FixedAssetDetail> {
    return this.assets.detail(id);
  }

  @Patch('fixed-assets/:id')
  @RequirePermissions('accounting.assets.manage')
  updateAsset(@Param('id', assetIdPipe) id: string, @Body(accountingBodyPipe) body: FixedAssetUpdateDto): Promise<FixedAssetDetail> {
    return this.assets.update(id, body);
  }

  @Post('fixed-assets/:id/dispose')
  @HttpCode(200)
  @RequirePermissions('accounting.assets.manage')
  dispose(@Param('id', assetIdPipe) id: string, @Body(accountingBodyPipe) body: AssetDisposalDto): Promise<FixedAssetDetail> {
    return this.assets.dispose(id, body);
  }

  // ── Depreciation ──

  @Get('depreciation-runs')
  @RequirePermissions('accounting.assets.view')
  listRuns(): Promise<DepreciationRunsResponse> {
    return this.runs.list();
  }

  @Get('depreciation-runs/preview')
  @RequirePermissions('accounting.assets.view')
  previewRun(@Query(accountingFilterPipe) query: DepreciationPeriodQueryDto): Promise<DepreciationPreviewResponse> {
    return this.runs.preview(query.period);
  }

  @Post('depreciation-runs')
  @RequirePermissions('accounting.assets.manage')
  postRun(@Body(accountingBodyPipe) body: DepreciationRunDto): Promise<DepreciationRunRow> {
    return this.runs.post(body.period);
  }

  @Post('depreciation-runs/:id/cancel')
  @HttpCode(200)
  @RequirePermissions('accounting.assets.manage')
  cancelRun(@Param('id', runIdPipe) id: string, @Body(accountingBodyPipe) body: DepreciationRunCancelDto): Promise<DepreciationRunRow> {
    return this.runs.cancel(id, body);
  }
}
