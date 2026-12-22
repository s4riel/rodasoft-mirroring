import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiTags } from '@nestjs/swagger';
import { RequirePermissions } from '../access/require-permissions.decorator';
import { UploadLimitInterceptor } from '../inventory/uploads.controller';
import { SaveBannerDto, SaveBranchWebDto, SaveNewsDto } from './site-content.dto';
import { WebContentService } from './web-content.service';

const MAX_PARSED_BYTES = 5 * 1024 * 1024;

/** A malformed id is simply a record that does not exist. */
const idPipe = new ParseUUIDPipe({
  exceptionFactory: () => new NotFoundException({ code: 'NOT_FOUND', message: 'Not found' }),
});

/** HU-TIE-04 · Editor of the website's content: banners, news, branches on the web and contact messages. */
@ApiTags('store')
@ApiBearerAuth()
@Controller('web-content')
@RequirePermissions('store.content.manage')
export class WebContentController {
  constructor(private readonly content: WebContentService) {}

  @Post('images')
  @HttpCode(201)
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    UploadLimitInterceptor,
    FileInterceptor('file', { limits: { fileSize: MAX_PARSED_BYTES + 1, files: 1 } }),
  )
  upload(@UploadedFile() file: { buffer: Buffer } | undefined) {
    return this.content.upload(file);
  }

  @Get('banners')
  banners() {
    return this.content.banners();
  }

  @Post('banners')
  createBanner(@Body() body: SaveBannerDto) {
    return this.content.createBanner(body);
  }

  @Patch('banners/:id')
  updateBanner(@Param('id', idPipe) id: string, @Body() body: SaveBannerDto) {
    return this.content.updateBanner(id, body);
  }

  @Delete('banners/:id')
  @HttpCode(204)
  deleteBanner(@Param('id', idPipe) id: string) {
    return this.content.deleteBanner(id);
  }

  @Get('news')
  news() {
    return this.content.news();
  }

  @Post('news')
  createNews(@Body() body: SaveNewsDto) {
    return this.content.createNews(body);
  }

  @Patch('news/:id')
  updateNews(@Param('id', idPipe) id: string, @Body() body: SaveNewsDto) {
    return this.content.updateNews(id, body);
  }

  @Delete('news/:id')
  @HttpCode(204)
  deleteNews(@Param('id', idPipe) id: string) {
    return this.content.deleteNews(id);
  }

  @Get('branches')
  branches() {
    return this.content.branches();
  }

  @Put('branches/:id')
  saveBranch(@Param('id', idPipe) id: string, @Body() body: SaveBranchWebDto) {
    return this.content.saveBranch(id, body);
  }

  @Get('messages')
  messages() {
    return this.content.messages();
  }
}
