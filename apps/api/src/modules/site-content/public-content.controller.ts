import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
  Query,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../auth/decorators';
import { StoreTenantGuard } from '../store/store-tenant.guard';
import { PublicContentService } from './public-content.service';
import { BannerQueryDto, ContactDto } from './site-content.dto';

const CACHE_CONTROL = 'public, max-age=60';
/** the company comes from these request headers, so a shared cache must keep one copy per value */
const VARY = 'Host, X-Forwarded-Host, X-Company';
/** messages a visitor may send per minute from one address */
const CONTACT_LIMIT = 5;

/** Anonymous endpoints of the website's content pages (HU-WEB-13…17). */
@ApiTags('store')
@Public()
@UseGuards(StoreTenantGuard)
// generous: the server-side render of every visitor reaches the API from the web server's one address
@Throttle({ default: { limit: 600, ttl: 60_000 } })
@Controller('store')
export class PublicContentController {
  constructor(private readonly content: PublicContentService) {}

  @Get('content/branches')
  @Header('Cache-Control', CACHE_CONTROL)
  @Header('Vary', VARY)
  branches() {
    return this.content.branches();
  }

  @Get('content/banners')
  @Header('Cache-Control', CACHE_CONTROL)
  @Header('Vary', VARY)
  banners(@Query() query: BannerQueryDto) {
    return this.content.banners(query.placement);
  }

  @Get('content/news')
  @Header('Cache-Control', CACHE_CONTROL)
  @Header('Vary', VARY)
  news() {
    return this.content.news();
  }

  @Get('content/news/:slug')
  @Header('Cache-Control', CACHE_CONTROL)
  @Header('Vary', VARY)
  post(@Param('slug') slug: string) {
    if (slug.length > 200)
      throw new BadRequestException({ code: 'VALIDATION_FAILED', message: 'Invalid request' });
    return this.content.post(slug);
  }

  @Get('content/images/:file')
  // the file name is unique per upload, so it never changes
  @Header('Cache-Control', 'public, max-age=86400, immutable')
  @Header('Vary', VARY)
  async image(@Param('file') file: string): Promise<StreamableFile> {
    const { content, type } = await this.content.image(file);
    return new StreamableFile(content, { type });
  }

  @Post('contact')
  @HttpCode(202)
  @Throttle({ default: { limit: CONTACT_LIMIT, ttl: 60_000 } })
  async contact(@Body() body: ContactDto): Promise<{ status: 'received' }> {
    await this.content.contact(body);
    return { status: 'received' };
  }
}
