import { ChangeDetectionStrategy, Component, computed, effect, inject, input, model, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { BANK_MOVEMENT_TYPE_LABELS, suggestedItf, type BankMovementDetail, type BankMovementFormContext, type BankMovementType, type BankMovementWriteRequest } from '@rodasoft/domain';
import { ButtonComponent, CheckboxComponent, FieldComponent, InputDirective, ModalComponent, MoneyInputComponent, NoteComponent, SelectComponent, SelectOption, ToastService } from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { accountingMessage, today } from '../accounting-format';
import { BanksApi } from './banks-api.service';
import { MOVEMENT_TYPE_OPTIONS, money } from './banks-format';

/**
 * The form of a bank movement (HU-CON-16): a deposit from cash, a withdrawal to cash, a transfer between two accounts, or a charge, the ITF
 * or an interest. The cash side of a deposit or withdrawal is the open shift of the user, or "Caja general" when there is none.
 */
@Component({
  selector: 'rs-bank-movement-dialog',
  imports: [ButtonComponent, CheckboxComponent, FieldComponent, FormsModule, InputDirective, ModalComponent, MoneyInputComponent, NoteComponent, SelectComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './bank-movement-dialog.component.html',
  styleUrl: './banks.scss',
})
export class BankMovementDialogComponent {
  private readonly api = inject(BanksApi);
  private readonly toast = inject(ToastService);

  readonly open = model(false);
  /** The type the form starts with. */
  readonly initialType = input<BankMovementType>('DEPOSIT');
  /** The account the form starts with. */
  readonly initialAccountId = input<string | null>(null);
  readonly saved = output<BankMovementDetail>();

  protected readonly typeOptions = MOVEMENT_TYPE_OPTIONS;
  protected readonly maxDate = today();
  protected readonly context = signal<BankMovementFormContext | null>(null);
  protected readonly loadError = signal<string | null>(null);
  protected readonly saving = signal(false);
  protected readonly submitError = signal<string | null>(null);

  protected readonly type = signal<BankMovementType>('DEPOSIT');
  protected readonly bankAccountId = signal<string | null>(null);
  protected readonly counterAccountId = signal<string | null>(null);
  protected readonly date = signal(today());
  protected readonly amount = signal<string | null>(null);
  protected readonly exchangeRate = signal<string | null>(null);
  protected readonly reference = signal('');
  protected readonly gloss = signal('');
  /** The user accepts the suggested ITF: it goes with the movement as a second `ITF` movement. */
  protected readonly withItf = signal(false);

  protected readonly accountOptions = computed<SelectOption<string>[]>(() => (this.context()?.accounts ?? []).map((a) => ({ value: a.id, label: `${a.name} · ${a.bankName} (${a.currency})` })));
  protected readonly counterOptions = computed<SelectOption<string>[]>(() => this.accountOptions().filter((o) => o.value !== this.bankAccountId()));
  protected readonly account = computed(() => this.context()?.accounts.find((a) => a.id === this.bankAccountId()) ?? null);
  protected readonly counter = computed(() => this.context()?.accounts.find((a) => a.id === this.counterAccountId()) ?? null);
  protected readonly isTransfer = computed(() => this.type() === 'TRANSFER');
  protected readonly isCash = computed(() => this.type() === 'DEPOSIT' || this.type() === 'WITHDRAWAL');
  /** Any USD account involved needs the rate of the day: the books are kept in Bs. */
  protected readonly needsRate = computed(() => this.account()?.currency === 'USD' || (this.isTransfer() && this.counter()?.currency === 'USD'));
  protected readonly cashNote = computed(() => {
    const shift = this.context()?.shift;
    const verb = this.type() === 'DEPOSIT' ? 'sale' : 'entra';
    return shift ? `El efectivo ${verb} de la caja de tu turno abierto (${shift.number} · ${shift.registerName}).` : `El efectivo ${verb} de Caja general.`;
  });
  protected readonly itf = computed(() => {
    const account = this.account();
    const context = this.context();
    if (this.type() === 'CHARGE' || this.type() === 'ITF' || this.type() === 'INTEREST' || !account || !context || !this.amount()) return null;
    return suggestedItf(this.amount() as string, account.currency, context.itfRate);
  });
  protected readonly canSave = computed(() => !!this.bankAccountId() && !!this.amount() && this.gloss().trim().length > 0 && (!this.isTransfer() || !!this.counterAccountId()) && (!this.needsRate() || !!this.exchangeRate()));

  constructor() {
    effect(() => {
      if (!this.open()) return;
      untracked(() => this.start());
    });
  }

  private start() {
    this.type.set(this.initialType());
    this.bankAccountId.set(this.initialAccountId());
    this.counterAccountId.set(null);
    this.date.set(today());
    this.amount.set(null);
    this.exchangeRate.set(null);
    this.reference.set('');
    this.gloss.set('');
    this.withItf.set(false);
    this.submitError.set(null);
    this.loadError.set(null);
    this.api.movementContext().subscribe({
      next: (context) => {
        this.context.set(context);
        if (!this.bankAccountId() && context.accounts.length === 1) this.bankAccountId.set(context.accounts[0].id);
      },
      error: (err: unknown) => this.loadError.set(accountingMessage(problemOf(err))),
    });
  }

  protected setType(type: BankMovementType) {
    this.type.set(type);
    if (type !== 'TRANSFER') this.counterAccountId.set(null);
  }

  protected typeLabel = (type: BankMovementType): string => BANK_MOVEMENT_TYPE_LABELS[type];
  protected money = money;

  protected save() {
    if (!this.canSave() || this.saving()) return;
    const body: BankMovementWriteRequest = {
      type: this.type(),
      bankAccountId: this.bankAccountId() as string,
      counterBankAccountId: this.isTransfer() ? this.counterAccountId() : null,
      date: this.date(),
      amount: this.amount() as string,
      exchangeRate: this.needsRate() ? this.exchangeRate() : null,
      reference: this.reference().trim() || null,
      gloss: this.gloss().trim(),
      withItf: !!this.itf() && this.withItf(),
    };
    this.saving.set(true);
    this.submitError.set(null);
    this.api.createMovement(body).subscribe({
      next: (movement) => {
        this.saving.set(false);
        this.open.set(false);
        this.toast.success(`Se registró el movimiento ${movement.number}.`);
        this.saved.emit(movement);
      },
      error: (err: unknown) => {
        this.saving.set(false);
        this.submitError.set(accountingMessage(problemOf(err)));
      },
    });
  }
}
