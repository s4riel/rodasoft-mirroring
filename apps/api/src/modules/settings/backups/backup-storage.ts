import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import type { Readable } from 'node:stream';
import type { Env } from '../../../config/env';
import { settingsErrors } from '../settings.errors';

/** A signed link lives this long: enough to start the download, too short to be shared around. */
export const BACKUP_LINK_TTL_SECONDS = 300;

/** Where the finished backups are read from (the worker writes them): an S3-compatible bucket or, in development, a local folder. */
@Injectable()
export class BackupStorage {
  private client?: S3Client;

  constructor(private readonly config: ConfigService<Env, true>) {}

  get isLocal(): boolean {
    return this.config.get('BACKUP_STORAGE', { infer: true }) === 'local';
  }

  /** A signed S3 URL (5 minutes) that downloads the object under a friendly file name. */
  async presign(key: string, fileName: string): Promise<string> {
    const bucket = this.config.get('BACKUP_S3_BUCKET', { infer: true });
    if (!bucket) throw settingsErrors.backupStorageNotConfigured();
    const command = new GetObjectCommand({ Bucket: bucket, Key: key, ResponseContentDisposition: `attachment; filename="${fileName}"` });
    return getSignedUrl(this.s3(), command, { expiresIn: BACKUP_LINK_TTL_SECONDS });
  }

  /** The file of the local driver as a stream; null when it does not exist (or the driver is not local). */
  async stream(key: string): Promise<{ stream: Readable; size: number } | null> {
    if (!this.isLocal) return null;
    const root = resolve(this.config.get('BACKUP_LOCAL_DIR', { infer: true }));
    const path = resolve(root, key);
    if (!path.startsWith(root + sep)) return null;
    try {
      const info = await stat(path);
      return { stream: createReadStream(path), size: info.size };
    } catch {
      return null;
    }
  }

  private s3(): S3Client {
    const get = <K extends keyof Env>(name: K) => this.config.get(name, { infer: true });
    const accessKeyId = get('BACKUP_S3_ACCESS_KEY_ID');
    const secretAccessKey = get('BACKUP_S3_SECRET_ACCESS_KEY');
    if (!accessKeyId || !secretAccessKey) throw settingsErrors.backupStorageNotConfigured();
    this.client ??= new S3Client({ region: get('BACKUP_S3_REGION'), endpoint: get('BACKUP_S3_ENDPOINT') || undefined, forcePathStyle: !!get('BACKUP_S3_ENDPOINT'), credentials: { accessKeyId, secretAccessKey } });
    return this.client;
  }
}
