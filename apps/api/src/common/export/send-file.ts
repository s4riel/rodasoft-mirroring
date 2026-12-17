import { StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import type { ExportFile } from './file-types';

/** Sets the download headers and returns the body. The controller takes `@Res({ passthrough: true })`. */
export function sendFile(res: Response, file: ExportFile): StreamableFile {
  res.setHeader('Content-Type', file.contentType);
  res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(file.filename)}"`);
  return new StreamableFile(file.content);
}
