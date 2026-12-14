import { ChangeDetectionStrategy, Component, computed, effect, inject, input, model, output, signal, untracked } from '@angular/core';
import {
  ACCOUNT_NAME_MAX,
  ACCOUNT_NATURE_LABELS,
  ACCOUNT_TYPE_LABELS,
  accountNature,
  accountTypeOfRoot,
  CASH_FLOW_CLASS_LABELS,
  STATEMENT_SECTION_LABELS,
  STATEMENT_SECTIONS,
  validateAccountCode,
  type AccountItem,
  type AccountNature,
  type AccountType,
  type CashFlowClass,
  type SaveAccountInput,
  type StatementSection,
  type UpdateAccountInput,
} from '@rodasoft/domain';
import { ButtonComponent, FieldComponent, InputDirective, ModalComponent, NoteComponent, SelectComponent, SwitchComponent } from '@rodasoft/ui';
import type { SelectOption } from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { AccountingApi } from '../accounting-api.service';
import { accountingMessage } from '../accounting-format';

const NO_FLOW = 'none';
const NO_SECTION = 'none';

interface AccountForm {
  code: string;
  name: string;
  type: AccountType;
  nature: AccountNature;
  currency: 'BOB' | 'USD';
  requiresParty: boolean;
  requiresCostCenter: boolean;
  cashFlowClass: string;
  statementSection: string;
}

const EMPTY: AccountForm = { code: '', name: '', type: 'ASSET', nature: 'DEBIT', currency: 'BOB', requiresParty: false, requiresCostCenter: false, cashFlowClass: NO_FLOW, statementSection: NO_SECTION };

const TYPE_OPTIONS: SelectOption<string>[] = (Object.keys(ACCOUNT_TYPE_LABELS) as AccountType[]).map((value) => ({ value, label: ACCOUNT_TYPE_LABELS[value] }));
const NATURE_OPTIONS: SelectOption<string>[] = (Object.keys(ACCOUNT_NATURE_LABELS) as AccountNature[]).map((value) => ({ value, label: ACCOUNT_NATURE_LABELS[value] }));
const CURRENCY_OPTIONS: SelectOption<string>[] = [
  { value: 'BOB', label: 'Bolivianos (BOB)' },
  { value: 'USD', label: 'Dólares (USD)' },
];
const FLOW_OPTIONS: SelectOption<string>[] = [
  { value: NO_FLOW, label: 'Sin clasificar' },
  ...(Object.keys(CASH_FLOW_CLASS_LABELS) as CashFlowClass[]).map((value) => ({ value, label: CASH_FLOW_CLASS_LABELS[value] })),
];

const SECTION_OPTIONS: SelectOption<string>[] = [
  { value: NO_SECTION, label: 'Heredar del grupo' },
  ...STATEMENT_SECTIONS.map((value) => ({ value, label: STATEMENT_SECTION_LABELS[value] })),
];

/**
 * CN-03 · New or edit account (HU-CON-07). Adding a sub-account pre-fills the code with the parent's prefix and takes its type; a root account
 * (level 1) picks its own type. The code is checked against the mask of the chart before it is sent, and the server checks it again.
 */
@Component({
  selector: 'rs-account-form-dialog',
  imports: [ButtonComponent, FieldComponent, InputDirective, ModalComponent, NoteComponent, SelectComponent, SwitchComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './account-form.dialog.html',
  styleUrl: './account-form.dialog.scss',
})
export class AccountFormDialog {
  private readonly api = inject(AccountingApi);

  readonly open = model(false);
  /** The account being edited; null to add one. */
  readonly account = input<AccountItem | null>(null);
  /** The account a new one hangs from; null for a new root account. */
  readonly parent = input<AccountItem | null>(null);
  /** Digits per level of the code. */
  readonly codeMask = input<readonly number[]>([1, 1, 1, 2, 3]);
  readonly maskHint = input('');
  readonly saved = output<AccountItem>();

  protected readonly typeOptions = TYPE_OPTIONS;
  protected readonly natureOptions = NATURE_OPTIONS;
  protected readonly currencyOptions = CURRENCY_OPTIONS;
  protected readonly flowOptions = FLOW_OPTIONS;
  protected readonly sectionOptions = SECTION_OPTIONS;
  /** Only income and expense accounts take a block of the income statement. */
  protected readonly takesSection = computed(() => this.form().type === 'INCOME' || this.form().type === 'EXPENSE');
  protected readonly nameMax = ACCOUNT_NAME_MAX;

  protected readonly form = signal<AccountForm>({ ...EMPTY });
  protected readonly submitted = signal(false);
  protected readonly saving = signal(false);
  protected readonly submitError = signal<string | null>(null);

  protected readonly editing = computed(() => this.account() !== null);
  /** The parent's code and name, for the read-only field. */
  protected readonly parentText = computed(() => {
    const parent = this.editing() ? null : this.parent();
    return parent ? `${parent.code} · ${parent.name}` : 'Ninguna (cuenta de nivel 1)';
  });
  protected readonly heading = computed(() => (this.editing() ? 'Editar cuenta' : this.parent() ? 'Nueva subcuenta' : 'Nueva cuenta'));
  /** The type follows the parent's below level 1; only a root account picks it. */
  protected readonly typeLocked = computed(() => (this.editing() ? (this.account()?.level ?? 1) > 1 : this.parent() !== null));
  /** The code of an account that already has entries cannot change. */
  protected readonly codeLocked = computed(() => this.account()?.hasMovements === true);
  protected readonly editedParentCode = computed(() => {
    const account = this.account();
    if (!account) return this.parent()?.code ?? null;
    const index = account.code.lastIndexOf('.');
    return index < 0 ? null : account.code.slice(0, index);
  });

  protected readonly codeError = computed(() => {
    if (!this.submitted()) return '';
    const code = this.form().code.trim();
    if (!code) return 'Escribe el código de la cuenta.';
    const checked = validateAccountCode(code, this.editedParentCode(), this.codeMask());
    if (checked.ok) return '';
    return checked.error === 'ACCOUNT_LEVEL_EXCEEDED' ? 'El plan de cuentas no tiene más niveles.' : `El código debe seguir el formato ${this.maskHint() || 'del plan'} y empezar con el de la cuenta superior.`;
  });
  protected readonly nameError = computed(() => {
    if (!this.submitted()) return '';
    const name = this.form().name.trim();
    if (!name) return 'Escribe el nombre de la cuenta.';
    return name.length > ACCOUNT_NAME_MAX ? `El nombre admite hasta ${ACCOUNT_NAME_MAX} caracteres.` : '';
  });

  constructor() {
    // every time the dialog opens it starts from the account, or from the parent's prefix
    effect(() => {
      if (!this.open()) return;
      untracked(() => {
        const account = this.account();
        const parent = this.parent();
        this.form.set(
          account
            ? {
                code: account.code,
                name: account.name,
                type: account.type,
                nature: account.nature,
                currency: account.currency,
                requiresParty: account.requiresParty,
                requiresCostCenter: account.requiresCostCenter,
                cashFlowClass: account.cashFlowClass ?? NO_FLOW,
                statementSection: account.statementSection ?? NO_SECTION,
              }
            : parent
              ? { ...EMPTY, code: `${parent.code}.`, type: parent.type, nature: parent.nature, currency: parent.currency }
              : { ...EMPTY },
        );
        this.submitted.set(false);
        this.saving.set(false);
        this.submitError.set(null);
      });
    });
  }

  protected set<K extends keyof AccountForm>(key: K, value: AccountForm[K]) {
    this.form.update((current) => ({ ...current, [key]: value }));
  }

  /** The root digit of a new level-1 code fixes the type and the nature, so they follow what is typed. */
  protected onCode(code: string) {
    this.set('code', code);
    if (this.typeLocked() || this.editing()) return;
    const type = accountTypeOfRoot(code.trim());
    if (type) this.form.update((current) => ({ ...current, type, nature: accountNature(type) }));
  }

  protected onType(value: unknown) {
    if (typeof value !== 'string' || !value) return;
    const type = value as AccountType;
    this.form.update((current) => ({ ...current, type, nature: accountNature(type) }));
  }

  protected submit() {
    if (this.saving()) return;
    this.submitted.set(true);
    if (this.codeError() || this.nameError()) return;
    const value = this.form();
    const flow = value.cashFlowClass === NO_FLOW ? null : (value.cashFlowClass as CashFlowClass);
    const section = this.takesSection() && value.statementSection !== NO_SECTION ? (value.statementSection as StatementSection) : null;
    const account = this.account();
    this.saving.set(true);
    this.submitError.set(null);
    const request = account
      ? this.api.updateAccount(account.id, {
          code: value.code.trim(),
          name: value.name.trim(),
          nature: value.nature,
          currency: value.currency,
          requiresParty: value.requiresParty,
          requiresCostCenter: value.requiresCostCenter,
          cashFlowClass: flow,
          statementSection: section,
          ...(this.typeLocked() ? {} : { type: value.type }),
          expectedUpdatedAt: account.updatedAt,
        } satisfies UpdateAccountInput)
      : this.api.createAccount({
          code: value.code.trim(),
          name: value.name.trim(),
          parentId: this.parent()?.id ?? null,
          type: value.type,
          nature: value.nature,
          currency: value.currency,
          requiresParty: value.requiresParty,
          requiresCostCenter: value.requiresCostCenter,
          cashFlowClass: flow,
          statementSection: section,
        } satisfies SaveAccountInput);
    request.subscribe({
      next: (saved) => {
        this.saving.set(false);
        this.open.set(false);
        this.saved.emit(saved);
      },
      error: (err: unknown) => {
        this.saving.set(false);
        this.submitError.set(accountingMessage(problemOf(err)));
      },
    });
  }
}
