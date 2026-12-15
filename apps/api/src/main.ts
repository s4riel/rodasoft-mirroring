import { Logger, ValidationPipe, VersioningType } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import type { Request, Response } from 'express';
import helmet from 'helmet';
import { writeFileSync } from 'node:fs';
import { Logger as PinoLogger } from 'nestjs-pino';
import { AppModule } from './app.module';
import type { Env } from './config/env';

const COMPRESSED_TYPES = /zip|gzip|png|jpe?g|webp|avif|gif|pdf|octet-stream|vnd\.openxmlformats/i;

/** Compresses JSON/text responses; skips opt-outs and formats that are already compressed (zip, images, xlsx, pdf). */
export function shouldCompress(req: Request, res: Response): boolean {
  if (req.headers['x-no-compression']) return false;
  const type = String(res.getHeader('Content-Type') ?? '');
  if (COMPRESSED_TYPES.test(type)) return false;
  return compression.filter(req, res);
}

async function bootstrap() {
  const exportIdx = process.argv.indexOf('--export-openapi');
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  app.useLogger(app.get(PinoLogger));
  const config = app.get(ConfigService<Env, true>);

  app.setGlobalPrefix('api');
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  app.use(helmet());
  // Railway has no Caddy in front (Caddy compresses in self-hosted prod); already-compressed downloads are skipped
  app.use(compression({ filter: shouldCompress }));
  app.use(cookieParser());
  app.enableCors({
    origin: config.get('CORS_ORIGINS').split(',').map((o: string) => o.trim()),
    credentials: true,
  });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  app.enableShutdownHooks();
  // behind Caddy: trust X-Forwarded-For / -Proto
  app.getHttpAdapter().getInstance().set('trust proxy', 1);

  const doc = SwaggerModule.createDocument(
    app,
    new DocumentBuilder()
      .setTitle('Rodasoft API')
      .setDescription('Rodalaser ERP: multi-company, inventory, sales, SIAT invoicing, purchasing, CRM and accounting')
      .setVersion('0.1.0')
      .addBearerAuth()
      .addApiKey({ type: 'apiKey', in: 'header', name: 'X-Company' }, 'company')
      .addSecurityRequirements('company')
      .build(),
  );

  if (exportIdx > -1) {
    const out = process.argv[exportIdx + 1] ?? 'dist/openapi.json';
    writeFileSync(out, JSON.stringify(doc, null, 2));
    Logger.log(`OpenAPI exported to ${out}`, 'Bootstrap');
    await app.close();
    return;
  }

  if (config.get('NODE_ENV') !== 'production') SwaggerModule.setup('api/docs', app, doc);

  const port = config.get('API_PORT');
  await app.listen(port);
  Logger.log(`API ready at http://localhost:${port}/api/v1 · documentation at /api/docs`, 'Bootstrap');
}

bootstrap();
