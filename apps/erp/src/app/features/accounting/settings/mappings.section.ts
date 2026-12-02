import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { AccountItem, AccountMappingGroupItem, AccountMappingItem } from '@rodasoft/domain';
import {
  AccountPickerComponent,
  ButtonComponent,
  DocTableCellDirective,
  DocTableColumn,
  DocTableComponent,
  DocTableRow,
  EmptyStateIllustratedComponent,
  NoteComponent,
  SkeletonComponent,
  StatusPillComponent,
  ToastService,
} from '@rodasoft/ui';
import type { AccountPickerOption } from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { AccountingApi } from '../accounting-api.service';
import { accountingMessage } from '../accounting-format';

const COLUMNS: DocTableColumn[] = [
  { key: 'label', label: 'Operación', width: 'var(--size-card-lg)' },
  { key: 'account', label: 'Cuenta contable', type: 'custom' },
  { key: 'state', label: 'Estado', type: 'custom', width: 'var(--size-filter)' },
];

/** CN-06 · The account each operation posts to (HU-CON-09), grouped; each choice saves on its own. A role without account shows "Sin cuenta". */
@Component({
  selector: 'rs-mappings-section',
  imports: [
    AccountPickerComponent,
    ButtonComponent,
    DocTableCellDirective,
    DocTableComponent,
    EmptyStateIllustratedComponent,
    FormsModule,
    NoteComponent,
    SkeletonComponent,
    StatusPillComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './mappings.section.html',
  styleUrl: '../accounting-list.scss',
})
export class MappingsSection {
  private readonly api = inject(AccountingApi);
  private readonly toast = inject(ToastService);

  protected readonly columns = COLUMNS;
  protected readonly skeletonRows = Array.from({ length: 4 }, (_, i) => i);
  protected readonly state = signal<'loading' | 'ready' | 'error' | 'forbidden'>('loading');
  protected readonly errorMessage = signal('');
  protected readonly groups = signal<readonly AccountMappingGroupItem[]>([]);
  protected readonly accounts = signal<readonly AccountPickerOption[]>([]);
  protected readonly saving = signal<string | null>(null);

  protected readonly missing = computed(() => this.groups().reduce((total, group) => total + group.items.filter((item) => !item.accountId).length, 0));
  protected readonly tables = computed(() =>
    this.groups().map((group) => ({
      group: group.group,
      label: group.label,
      items: group.items,
      rows: group.items.map<DocTableRow>((item) => ({ id: item.role, label: item.label, cells: { label: item.label, account: null, state: null } })),
    })),
  );

  constructor() {
    this.reload();
  }

  protected reload() {
    this.state.set('loading');
    this.api.accounts({ status: 'ACTIVE' }).subscribe({
      next: (accounts) => {
        this.accounts.set(accounts.map((account: AccountItem) => ({ id: account.id, code: account.code, name: account.name, postable: account.isPostable })));
        this.api.mappings().subscribe({
          next: (groups) => {
            this.groups.set(groups);
            this.state.set('ready');
          },
          error: (err: unknown) => this.fail(err),
        });
      },
      error: (err: unknown) => this.fail(err),
    });
  }

  private fail(err: unknown) {
    const problem = problemOf(err);
    this.errorMessage.set(accountingMessage(problem));
    this.state.set(problem.status === 403 ? 'forbidden' : 'error');
  }

  protected itemOf(group: AccountMappingGroupItem['group'], role: string): AccountMappingItem | undefined {
    return this.groups().find((g) => g.group === group)?.items.find((item) => item.role === role);
  }

  protected onPick(item: AccountMappingItem, accountId: string | null) {
    if (accountId === item.accountId || this.saving()) return;
    this.saving.set(item.role);
    this.api.setMapping(item.role, accountId).subscribe({
      next: (saved) => {
        this.saving.set(null);
        this.groups.update((groups) => groups.map((group) => ({ ...group, items: group.items.map((current) => (current.role === saved.role ? saved : current)) })));
        this.toast.success(`Cuenta de «${saved.label}» guardada.`);
      },
      error: (err: unknown) => {
        this.saving.set(null);
        this.toast.danger(accountingMessage(problemOf(err)));
        // the picker already shows the refused choice: load again so it shows what the server still holds
        this.reload();
      },
    });
  }
}
