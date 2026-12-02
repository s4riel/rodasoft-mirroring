import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const destroy = jest.fn();
jest.mock('cloudinary', () => ({ v2: { config: jest.fn(), uploader: { destroy: (...args: unknown[]) => destroy(...args) }, url: jest.fn() } }));

import { CloudinaryStorageDriver, LocalStorageDriver } from './storage.driver';

describe('removing a stored file', () => {
  it('the local driver deletes it, and a key that does not exist is not an error', async () => {
    const root = await mkdtemp(join(tmpdir(), 'rs-storage-'));
    try {
      const driver = new LocalStorageDriver(root);
      await driver.put('c1/customer-document/a_v1.pdf', Buffer.from('%PDF-1.4'));
      await driver.remove('c1/customer-document/a_v1.pdf');
      expect(await driver.get('c1/customer-document/a_v1.pdf')).toBeNull();
      await expect(driver.remove('c1/customer-document/missing.pdf')).resolves.toBeUndefined();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('the local driver refuses a key that climbs out of its root', async () => {
    const root = await mkdtemp(join(tmpdir(), 'rs-storage-'));
    try {
      await writeFile(join(root, '..', 'outside.txt'), 'x').catch(() => undefined);
      await expect(new LocalStorageDriver(root).remove('../outside.txt')).rejects.toThrow('outside the storage root');
      expect(await readFile(join(root, '..', 'outside.txt'), 'utf8').catch(() => 'x')).toBe('x');
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(join(root, '..', 'outside.txt'), { force: true });
    }
  });

  it('Cloudinary destroys a PDF as a raw asset keeping its extension, and an image without it', async () => {
    const driver = new CloudinaryStorageDriver({ cloudName: 'c', apiKey: 'k', apiSecret: 's', folder: 'rodasoft' });
    destroy.mockResolvedValue({ result: 'ok' });
    await driver.remove('co/customer-document/rut_v1.pdf');
    expect(destroy).toHaveBeenLastCalledWith('rodasoft/co/customer-document/rut_v1.pdf', { resource_type: 'raw', type: 'upload', invalidate: true });
    await driver.remove('co/customer-document/foto_v1.png');
    expect(destroy).toHaveBeenLastCalledWith('rodasoft/co/customer-document/foto_v1', { resource_type: 'image', type: 'upload', invalidate: true });
  });
});
