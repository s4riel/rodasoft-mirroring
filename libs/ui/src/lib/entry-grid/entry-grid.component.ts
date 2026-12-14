import { booleanAttribute, ChangeDetectionStrategy, Component, computed, ElementRef, inject, input, model, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AccountPickerComponent, AccountPickerOption } from '../account-picker/account-picker.component';
import { ButtonComponent } from '../button/button.component';
import { IconComponent } from '../icon/icon.component';
import { IconButtonComponent } from '../icon-button/icon-button.component';
import { InputDirective } from '../input/input.component';
import { formatAmount, fromCents, toCents } from '../money-input/money-amount';
import { MoneyInputComponent } from '../money-input/money-input.component';
import { SelectComponent, SelectOption } from '../select/select.component';

/** An account the grid offers; the two flags tell which cells the line must fill. */
export interface EntryGridAccount extends AccountPickerOption {
  requiresParty?: boolean;
  requiresCostCenter?: boolean;
}

/** One line of a voucher as the grid edits it. Amounts are decimal text (`"1234.50"`) or `null`; `partyKey` is `"CUSTOMER:<id>"` / `"SUPPLIER:<id>"`. */
export interface EntryGridLine {
  key: number;
  accountId: string | null;
  debit: string | null;
  credit: string | null;
  partyKey: string | null;
  costCenterId: string | null;
  /** The bank account of a line on a bank ledger account (HU-CON-04); `null` on any other line. */
  bankAccountId: string | null;
  gloss: string;
}

/** A bank account a line can be tagged with: it is offered on the lines of its own ledger account. */
export interface EntryGridBankAccount {
  value: string;
  label: string;
  ledgerAccountId: string | null;
}

let nextLineKey = 1;
/** A blank line with a key that is unique for the page. */
export const newEntryGridLine = (): EntryGridLine => ({ key: nextLineKey++, accountId: null, debit: null, credit: null, partyKey: null, costCenterId: null, bankAccountId: null, gloss: '' });

/**
 * Not in Figma yet (add to the Design System): the lines of a voucher, edited like a spreadsheet. Each row has the account (`rs-account-picker`), the customer
 * or supplier, the cost center, the line gloss and the two amounts (`rs-money-input`); a row has an amount in Debe or in Haber, never in both. The footer is
 * always in sight and shows Debe, Haber and the Diferencia, which turns green when the voucher balances.
 * Keyboard: Tab moves between the cells; Enter in an amount adds a line when it is the last one; `=` in an amount writes what balances the voucher into that
 * cell; Ctrl+Enter asks to save (`saveRequested`). Amounts are summed as whole cents, never as `number`.
 */
@Component({
  selector: 'rs-entry-grid',
  imports: [AccountPickerComponent, ButtonComponent, FormsModule, IconButtonComponent, IconComponent, InputDirective, MoneyInputComponent, SelectComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown)': 'onKeydown($event)' },
  templateUrl: './entry-grid.component.html',
  styleUrl: './entry-grid.component.scss',
})
export class EntryGridComponent {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly lines = model<readonly EntryGridLine[]>([]);
  readonly accounts = input<readonly EntryGridAccount[]>([]);
  /** Customers and suppliers, with `value` = `"CUSTOMER:<id>"` / `"SUPPLIER:<id>"`. */
  readonly parties = input<readonly SelectOption<string>[]>([]);
  readonly costCenters = input<readonly SelectOption<string>[]>([]);
  /** The bank accounts of the company; the column appears when there is at least one. */
  readonly bankAccounts = input<readonly EntryGridBankAccount[]>([]);
  readonly readonly = input(false, { transform: booleanAttribute });
  /** Keys of the lines the last save refused; they are drawn in error. */
  readonly invalidLines = input<readonly number[]>([]);
  /** Ctrl+Enter was pressed. */
  readonly saveRequested = output<void>();

  protected readonly accountById = computed(() => new Map(this.accounts().map((account) => [account.id, account])));
  protected readonly debitCents = computed(() => this.lines().reduce((sum, line) => sum + toCents(line.debit), 0n));
  protected readonly creditCents = computed(() => this.lines().reduce((sum, line) => sum + toCents(line.credit), 0n));
  protected readonly debitTotal = computed(() => formatCents(this.debitCents()));
  protected readonly creditTotal = computed(() => formatCents(this.creditCents()));
  /** Debe − Haber as decimal text. */
  protected readonly difference = computed(() => formatCents(this.debitCents() - this.creditCents()));
  protected readonly balanced = computed(() => this.debitCents() === this.creditCents() && this.debitCents() > 0n);

  protected requiresParty(line: EntryGridLine): boolean {
    return !!line.accountId && !!this.accountById().get(line.accountId)?.requiresParty;
  }
  protected requiresCostCenter(line: EntryGridLine): boolean {
    return !!line.accountId && !!this.accountById().get(line.accountId)?.requiresCostCenter;
  }
  /** The bank accounts that hang from the ledger account of the line. */
  protected bankOptions(line: EntryGridLine): SelectOption<string>[] {
    if (!line.accountId) return [];
    return this.bankAccounts().filter((bank) => bank.ledgerAccountId === line.accountId).map((bank) => ({ value: bank.value, label: bank.label }));
  }
  /** Changing the account clears a bank account that no longer belongs to it; a single candidate is picked for the user. */
  protected setAccount(key: number, accountId: string | null): void {
    const bankIds = this.bankAccounts().filter((bank) => bank.ledgerAccountId === accountId);
    this.patch(key, { accountId, bankAccountId: bankIds.length === 1 ? bankIds[0].value : null });
  }
  protected isInvalid(line: EntryGridLine): boolean {
    return this.invalidLines().includes(line.key);
  }

  protected patch(key: number, change: Partial<EntryGridLine>): void {
    this.lines.update((lines) => lines.map((line) => (line.key === key ? { ...line, ...change } : line)));
  }

  /** An amount in one side clears the other one: a line is either a debit or a credit. */
  protected setAmount(key: number, side: 'debit' | 'credit', value: string | null): void {
    const filled = toCents(value) > 0n;
    this.patch(key, side === 'debit' ? { debit: value, ...(filled ? { credit: null } : {}) } : { credit: value, ...(filled ? { debit: null } : {}) });
  }

  /** `=`: writes into the cell what makes the other lines balance; if they need the opposite side, the amount goes there. */
  protected balanceLine(key: number, side: 'debit' | 'credit'): void {
    const others = this.lines().filter((line) => line.key !== key);
    const debit = others.reduce((sum, line) => sum + toCents(line.debit), 0n);
    const credit = others.reduce((sum, line) => sum + toCents(line.credit), 0n);
    const missing = side === 'debit' ? credit - debit : debit - credit;
    if (missing > 0n) this.patch(key, side === 'debit' ? { debit: fromCents(missing), credit: null } : { credit: fromCents(missing), debit: null });
    else if (missing < 0n) this.patch(key, side === 'debit' ? { credit: fromCents(-missing), debit: null } : { debit: fromCents(-missing), credit: null });
  }

  addLine(): void {
    const line = newEntryGridLine();
    this.lines.update((lines) => [...lines, line]);
    this.focusAccountOf(line.key);
  }

  protected remove(key: number): void {
    this.lines.update((lines) => lines.filter((line) => line.key !== key));
  }

  /** Enter in an amount of the last line opens the next one. */
  protected enterIn(key: number): void {
    const lines = this.lines();
    if (lines[lines.length - 1]?.key === key) this.addLine();
  }

  protected onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      this.saveRequested.emit();
    }
  }

  private focusAccountOf(key: number): void {
    queueMicrotask(() => {
      setTimeout(() => this.host.nativeElement.querySelector<HTMLInputElement>(`[data-line="${key}"] input[role="combobox"]`)?.focus());
    });
  }
}

/** Cents as the footer writes them: `1.234,50`, with a minus sign when negative. */
function formatCents(cents: bigint): string {
  const text = formatAmount(fromCents(cents < 0n ? -cents : cents));
  return cents < 0n ? `-${text}` : text;
}
