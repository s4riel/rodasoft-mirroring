import { ASSET_ACQUISITION_SOURCE_LABELS, ASSET_ACQUISITION_SOURCES, FIXED_ASSET_STATUS_LABELS, FIXED_ASSET_STATUSES, type FixedAssetStatus } from '@rodasoft/domain';
import { formatAmount, type SelectOption, type Status } from '@rodasoft/ui';

/** `1234.5` as `1.234,50`; empty for no value. */
export const money = (amount: string | null | undefined): string => (amount ? formatAmount(amount) : '');

/** An amount in bolivianos: `Bs 1.234,50`. */
export const bs = (amount: string | null | undefined): string => (amount ? `Bs ${formatAmount(amount)}` : '');

const STATUS_PILLS: Record<FixedAssetStatus, Status> = { ACTIVE: 'success', FULLY_DEPRECIATED: 'info', DISPOSED: 'idle', SOLD: 'idle' };

export const assetPill = (status: FixedAssetStatus): { label: string; status: Status } => ({ label: FIXED_ASSET_STATUS_LABELS[status], status: STATUS_PILLS[status] });

export const STATUS_OPTIONS: SelectOption<string>[] = [{ value: '', label: 'Todos los estados' }, ...FIXED_ASSET_STATUSES.map((value) => ({ value, label: FIXED_ASSET_STATUS_LABELS[value] }))];

export const SOURCE_OPTIONS: SelectOption<string>[] = ASSET_ACQUISITION_SOURCES.map((value) => ({ value, label: ASSET_ACQUISITION_SOURCE_LABELS[value] }));

/** The route of an entry of the journal. */
export const entryLink = (entry: { id: string }): string[] => ['/accounting/entries', entry.id];
