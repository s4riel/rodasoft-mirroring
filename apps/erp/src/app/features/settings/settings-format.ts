import type { ApiProblem } from '@rodasoft/domain';
import { messageFor } from '../../core/api-error';

export { formatDay, formatInstant, formatRate, today } from '../accounting/accounting-format';

/** The message of an API error for the Settings screens (the shared Spanish messages, or the server's text). */
export function settingsMessage(problem: Pick<ApiProblem, 'code' | 'message'>): string {
  return messageFor(problem.code) ?? problem.message;
}
