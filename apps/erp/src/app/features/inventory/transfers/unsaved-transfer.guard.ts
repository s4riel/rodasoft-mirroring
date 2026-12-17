import { unsavedChangesGuard } from '../../../core/unsaved-changes.guard';

export type { ConfirmsLeave } from '../../../core/unsaved-changes.guard';

/** The transfer editor asks before leaving with changes that were not saved. */
export const unsavedTransferGuard = unsavedChangesGuard;
