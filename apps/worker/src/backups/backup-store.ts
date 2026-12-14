import { DeleteObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import { createWriteStream } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { Readable } from 'node:stream';

/** Where the dumps are written: an S3-compatible bucket in production, a local folder in development. */
export interface BackupStore {
  /** Writes the stream under `key`. Rejects when the stream errors or the storage fails. */
  put(key: string, body: Readable): Promise<void>;
  /** Deletes the object; a key that does not exist is not an error. */
  remove(key: string): Promise<void>;
}

export class LocalBackupStore implements BackupStore {
  private readonly root: string;

  constructor(dir: string) {
    this.root = resolve(dir);
  }

  async put(key: string, body: Readable): Promise<void> {
    const path = this.pathOf(key);
    await mkdir(dirname(path), { recursive: true });
    await pipeline(body, createWriteStream(path));
  }

  async remove(key: string): Promise<void> {
    await rm(this.pathOf(key), { force: true });
  }

  private pathOf(key: string): string {
    const path = resolve(this.root, key);
    if (!path.startsWith(this.root + sep)) throw new Error('Invalid backup key');
    return path;
  }
}

export interface S3BackupConfig {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
}

export class S3BackupStore implements BackupStore {
  private readonly client: S3Client;

  constructor(private readonly config: S3BackupConfig) {
    this.client = new S3Client({ region: config.region, endpoint: config.endpoint || undefined, forcePathStyle: !!config.endpoint, credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey } });
  }

  /** Multipart upload: the dump streams through without being held in memory or written to disk. */
  async put(key: string, body: Readable): Promise<void> {
    const upload = new Upload({ client: this.client, params: { Bucket: this.config.bucket, Key: key, Body: body, ContentType: 'application/octet-stream' }, queueSize: 3, partSize: 16 * 1024 * 1024, leavePartsOnError: false });
    await upload.done();
  }

  async remove(key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.config.bucket, Key: key }));
  }
}
