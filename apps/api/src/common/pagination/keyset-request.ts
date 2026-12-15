import { BadRequestException } from '@nestjs/common';
import { clampKeysetLimit, decodeCursor, type KeysetPosition } from '@rodasoft/domain';

export interface KeysetRequest {
  limit: number;
  after: KeysetPosition | null;
}

/** null = the caller asked for the classic `page`/`total` answer. A cursor this API did not issue is a 400. */
export function keysetRequestOf(query: { keyset?: boolean; cursor?: string; limit?: number }, max?: number): KeysetRequest | null {
  if (!query.keyset && !query.cursor) return null;
  const limit = clampKeysetLimit(query.limit, max);
  if (!query.cursor) return { limit, after: null };
  const after = decodeCursor(query.cursor);
  if (!after) throw new BadRequestException({ code: 'INVALID_CURSOR', message: 'The cursor is not valid' });
  return { limit, after };
}
