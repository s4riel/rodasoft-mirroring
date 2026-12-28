import { detectUploadType, UPLOAD_LIMITS } from '@rodasoft/domain';

export const PROOF_ACCEPT = '.jpg,.jpeg,.png,.webp,.pdf,image/jpeg,image/png,image/webp,application/pdf';

export type ProofRejection = 'FILE_TOO_LARGE' | 'UNSUPPORTED_FILE_TYPE';

const head = (file: Blob): Promise<Uint8Array> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(file.slice(0, 16));
  });

/** The API's own rules, checked before sending: size, and the type read from the content rather than the name. */
export async function checkProof(file: Blob): Promise<ProofRejection | null> {
  const limits = UPLOAD_LIMITS['payment-proof'];
  if (file.size > limits.maxBytes) return 'FILE_TOO_LARGE';
  const type = detectUploadType(await head(file));
  return type && limits.types.includes(type) ? null : 'UNSUPPORTED_FILE_TYPE';
}
