import { createDecipheriv } from 'node:crypto';

/** Opens a value sealed by the API's `SecretsService` (`v1.<iv>.<tag>.<data>`, AES-256-GCM, key in SECRETS_KEY). */
export function openSealed(payload: string, keyBase64: string): string {
  const key = Buffer.from(keyBase64, 'base64');
  if (key.length !== 32) throw new Error('SECRETS_KEY must be 32 bytes (base64) in the worker to open the mail credentials');
  const [version, iv, tag, data] = payload.split('.');
  if (version !== 'v1') throw new Error('Unknown sealed format');
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8');
}
