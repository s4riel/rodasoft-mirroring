import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { POS_BANK_METHOD_LABELS, POS_BANK_METHODS, type BankAccountRow, type BankAccountWriteRequest, type BankCurrency, type BankMovementType, type LedgerAccountRef, type PosBankMethod } from '@rodasoft/domain';
import {
  ButtonComponent,
  CanDirective,
  CheckboxComponent,
  EmptyStateIllustratedComponent,
  FieldComponent,
  IconComponent,
  InputDirective,
  ModalComponent,
  NoteComponent,
  PageHeaderComponent,
  SelectComponent,
  SelectOption,
  SkeletonComponent,
  StatusPillComponent,
  ToastService,
} from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { accountingMessage, periodLabel, today } from '../accounting-format';
import { BankMovementDialogComponent } from './bank-movement-dialog.component';
import { BanksApi } from './banks-api.service';
import { CURRENCY_OPTIONS, moneyIn } from './banks-format';

type LoadState = 'loading' | 'ready' | 'error' | 'forbidden';

/**
 * CN-17 · Bancos (HU-CON-16): the bank accounts of the company with their book balance, the last month reconciled and the POS methods each one receives.
 * From here the user creates and edits accounts, registers movements and goes to the book of one account or to the statement import.
 */
@Component({
  selector: 'rs-banks-page',
  imports: [
    BankMovementDialogComponent,
    ButtonComponent,
    CanDirective,
    CheckboxComponent,
    EmptyStateIllustratedComponent,
    FieldComponent,
    FormsModule,
    IconComponent,
    InputDirective,
    ModalComponent,
    NoteComponent,
    PageHeaderComponent,
    RouterLink,
    SelectComponent,
    SkeletonComponent,
    StatusPillComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './banks.page.html',
  styleUrl: './banks.scss',
})
export class BanksPage {
  private readonly api = inject(BanksApi);
  private readonly toast = inject(ToastService);

  protected readonly breadcrumbs = [{ label: 'Inicio', link: '/' }, { label: 'Contabilidad', link: '/accounting' }, { label: 'Bancos' }];
  protected readonly skeletonRows = Array.from({ length: 3 }, (_, i) => i);
  protected readonly currencyOptions = CURRENCY_OPTIONS;
  protected readonly posMethods = POS_BANK_METHODS.map((value) => ({ value, label: POS_BANK_METHOD_LABELS[value] }));
  protected readonly moneyIn = moneyIn;
  /** The month the reconciliation opens on: the current one. */
  protected readonly currentPeriod = today().slice(0, 7);
  protected readonly periodLabel = periodLabel;
  protected readonly methodLabel = (method: PosBankMethod): string => POS_BANK_METHOD_LABELS[method];

  protected readonly state = signal<LoadState>('loading');
  protected readonly errorMessage = signal('');
  protected readonly accounts = signal<readonly BankAccountRow[]>([]);
  protected readonly ledgerOptions = signal<readonly LedgerAccountRef[]>([]);
  protected readonly showInactive = signal(false);

  // the account form
  protected readonly formOpen = signal(false);
  protected readonly editing = signal<BankAccountRow | null>(null);
  protected readonly name = signal('');
  protected readonly bankName = signal('');
  protected readonly accountNumber = signal('');
  protected readonly currency = signal<BankCurrency>('BOB');
  protected readonly methods = signal<readonly PosBankMethod[]>([]);
  protected readonly ledgerAccountId = signal<string | null>(null);
  protected readonly saving = signal(false);
  protected readonly formError = signal<string | null>(null);

  // the movement dialog
  protected readonly movementOpen = signal(false);
  protected readonly movementType = signal<BankMovementType>('DEPOSIT');
  protected readonly movementAccountId = signal<string | null>(null);

  protected readonly ledgerSelectOptions = computed<SelectOption<string>[]>(() => this.ledgerOptions().map((a) => ({ value: a.id, label: `${a.code} · ${a.name}` })));
  protected readonly canSave = computed(() => this.name().trim() !== '' && this.bankName().trim() !== '' && this.accountNumber().trim() !== '');

  constructor() {
    this.load();
  }

  protected load() {
    this.state.set('loading');
    this.api.accounts(this.showInactive()).subscribe({
      next: (response) => {
        this.accounts.set(response.items);
        this.ledgerOptions.set(response.ledgerOptions);
        this.state.set('ready');
      },
      error: (err: unknown) => {
        const problem = problemOf(err);
        this.errorMessage.set(accountingMessage(problem));
        this.state.set(problem.status === 403 ? 'forbidden' : 'error');
      },
    });
  }

  protected toggleInactive(value: boolean) {
    this.showInactive.set(value);
    this.load();
  }

  protected openCreate() {
    this.editing.set(null);
    this.name.set('');
    this.bankName.set('');
    this.accountNumber.set('');
    this.currency.set('BOB');
    this.methods.set([]);
    this.ledgerAccountId.set(null);
    this.formError.set(null);
    this.formOpen.set(true);
  }

  protected openEdit(account: BankAccountRow) {
    this.editing.set(account);
    this.name.set(account.name);
    this.bankName.set(account.bankName);
    this.accountNumber.set(account.accountNumber);
    this.currency.set(account.currency);
    this.methods.set(account.posMethods);
    this.ledgerAccountId.set(account.ledgerAccount?.id ?? null);
    this.formError.set(null);
    this.formOpen.set(true);
  }

  protected hasMethod(method: PosBankMethod): boolean {
    return this.methods().includes(method);
  }

  protected toggleMethod(method: PosBankMethod, on: boolean) {
    this.methods.update((list) => (on ? [...list.filter((m) => m !== method), method] : list.filter((m) => m !== method)));
  }

  protected save() {
    if (!this.canSave() || this.saving()) return;
    const editing = this.editing();
    const body: BankAccountWriteRequest = {
      name: this.name().trim(),
      bankName: this.bankName().trim(),
      accountNumber: this.accountNumber().trim(),
      currency: this.currency(),
      posMethods: [...this.methods()],
      ledgerAccountId: this.ledgerAccountId(),
      ...(editing ? { expectedUpdatedAt: editing.updatedAt } : {}),
    };
    this.saving.set(true);
    this.formError.set(null);
    const request = editing ? this.api.updateAccount(editing.id, body) : this.api.createAccount(body);
    request.subscribe({
      next: (saved) => {
        this.saving.set(false);
        this.formOpen.set(false);
        this.toast.success(editing ? `Se guardó la cuenta ${saved.name}.` : `Se creó la cuenta ${saved.name}.`);
        this.load();
      },
      error: (err: unknown) => {
        this.saving.set(false);
        this.formError.set(accountingMessage(problemOf(err)));
      },
    });
  }

  protected setActive(account: BankAccountRow, active: boolean) {
    (active ? this.api.activateAccount(account.id) : this.api.deactivateAccount(account.id)).subscribe({
      next: () => {
        this.toast.success(active ? `La cuenta ${account.name} está activa.` : `La cuenta ${account.name} quedó inactiva.`);
        this.load();
      },
      error: (err: unknown) => this.toast.danger(accountingMessage(problemOf(err))),
    });
  }

  protected newMovement(type: BankMovementType, accountId: string | null = null) {
    this.movementType.set(type);
    this.movementAccountId.set(accountId);
    this.movementOpen.set(true);
  }
}
