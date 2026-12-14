import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { LEGAL_BOOK_LABELS, LEGAL_BOOK_MAX_FOLIO, type FiscalYearItem, type LegalBookKind, type LegalBooksResponse, type LegalBookSummary } from '@rodasoft/domain';
import {
  ButtonComponent,
  EmptyStateIllustratedComponent,
  FieldComponent,
  IconComponent,
  InputDirective,
  NoteComponent,
  PageHeaderComponent,
  SelectComponent,
  SelectOption,
  SkeletonComponent,
  ToastService,
} from '@rodasoft/ui';
import type { Subscription } from 'rxjs';
import { problemOf } from '../../../core/api-error';
import { saveBlob } from '../../../core/file-download';
import { AccountingApi } from '../accounting-api.service';
import { accountingMessage, formatInstant, today } from '../accounting-format';

type LoadState = 'loading' | 'ready' | 'error' | 'forbidden';

const REFRESH_DELAY_MS = 1500;

const FILE_NAMES: Record<LegalBookKind, string> = { JOURNAL: 'libro-diario', LEDGER: 'libro-mayor', INVENTORY_BALANCES: 'libro-de-inventarios-y-balances' };

/** The setting that is empty, as the person who prints the books knows it. */
const SIGNATURE_LABELS: Record<string, string> = {
  'accounting.signatures.legalRepName': 'nombre del representante legal',
  'accounting.signatures.legalRepId': 'documento del representante legal',
  'accounting.signatures.accountantName': 'nombre del contador',
  'accounting.signatures.accountantRegistration': 'matrícula del contador',
};

/**
 * CN-25 · The legal books for the notary (HU-CON-22): the Libro Diario, the Libro Mayor and the Libro de Inventarios y Balances of a fiscal year as PDF
 * files with continuous folios. Each book remembers its last export so the next one starts at the folio that follows; the folio can be changed when
 * the notary's book does not start at 1.
 */
@Component({
  selector: 'rs-legal-books-page',
  imports: [ButtonComponent, EmptyStateIllustratedComponent, FieldComponent, IconComponent, InputDirective, NoteComponent, PageHeaderComponent, SelectComponent, SkeletonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './legal-books.page.html',
  styleUrls: ['../accounting-list.scss', '../books/books.scss', './legal-books.page.scss'],
})
export class LegalBooksPage {
  private readonly api = inject(AccountingApi);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly breadcrumbs = [{ label: 'Inicio', link: '/' }, { label: 'Contabilidad', link: '/accounting' }, { label: 'Libros legales' }];
  protected readonly labels = LEGAL_BOOK_LABELS;
  protected readonly formatInstant = formatInstant;
  protected readonly skeletonRows = Array.from({ length: 3 }, (_, i) => i);

  protected readonly state = signal<LoadState>('loading');
  protected readonly errorMessage = signal('');
  protected readonly data = signal<LegalBooksResponse | null>(null);
  protected readonly fiscalYears = signal<readonly FiscalYearItem[]>([]);
  protected readonly fiscalYearId = signal<string | null>(null);
  /** The folio typed per book; a book without a typed one starts at its suggestion. */
  protected readonly typedFolio = signal<Readonly<Partial<Record<LegalBookKind, string>>>>({});
  protected readonly generating = signal<LegalBookKind | null>(null);
  protected readonly generateError = signal<string | null>(null);

  protected readonly yearOptions = computed<SelectOption<string>[]>(() => this.fiscalYears().map((year) => ({ value: year.id, label: `Gestión ${year.year}` })));
  protected readonly missingSignatures = computed(() => (this.data()?.missingSignatures ?? []).map((key) => SIGNATURE_LABELS[key] ?? key));

  private request: Subscription | null = null;
  private refreshTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.request?.unsubscribe();
      if (this.refreshTimer) clearTimeout(this.refreshTimer);
    });
    this.api.fiscalYears().subscribe({
      next: (years) => {
        this.fiscalYears.set(years);
        const current = years.find((year) => today() >= year.startDate && today() <= year.endDate) ?? years[years.length - 1];
        this.fiscalYearId.set(current?.id ?? null);
        this.load();
      },
      error: (err: unknown) => this.fail(problemOf(err)),
    });
  }

  protected setYear(id: unknown) {
    if (typeof id !== 'string') return;
    this.fiscalYearId.set(id);
    this.typedFolio.set({});
    this.load();
  }

  protected folioOf(summary: LegalBookSummary): string {
    return this.typedFolio()[summary.book] ?? (summary.suggestedFirstFolio === null ? '' : String(summary.suggestedFirstFolio));
  }

  /** Where the numbering continues from, or that it starts a new book. */
  protected hintOf(summary: LegalBookSummary): string {
    if (summary.suggestedFirstFolio === null) return 'Llegó al último folio (1.000.000): escribe el folio desde el que reiniciar';
    const from = summary.continuesFrom;
    return from ? `Continúa del folio ${from.folio} de la gestión ${from.fiscalYear}` : 'Primer libro: empieza en el folio 1';
  }

  protected setFolio(book: LegalBookKind, value: string) {
    this.typedFolio.update((current) => ({ ...current, [book]: value }));
  }

  /** Whether the typed folio is a whole number from 1. */
  protected folioValid(summary: LegalBookSummary): boolean {
    const folio = this.folioOf(summary).trim();
    return /^[1-9]\d{0,6}$/.test(folio) && Number(folio) <= LEGAL_BOOK_MAX_FOLIO;
  }

  /** The message under the folio: none while it is valid, and none for the empty field of a book that used up its folios (the hint already asks for one). */
  protected folioError(summary: LegalBookSummary): string {
    if (this.folioValid(summary) || (summary.suggestedFirstFolio === null && this.typedFolio()[summary.book] === undefined)) return '';
    return 'Escribe un número entero desde 1 hasta 1.000.000.';
  }

  protected reload() {
    this.load();
  }

  protected generate(summary: LegalBookSummary) {
    if (this.generating() || !this.folioValid(summary)) return;
    const data = this.data();
    this.generating.set(summary.book);
    this.generateError.set(null);
    this.api.exportLegalBook(summary.book, this.fiscalYearId() ?? undefined, Number(this.folioOf(summary).trim())).subscribe({
      next: (blob) => {
        this.generating.set(null);
        saveBlob(blob, `${FILE_NAMES[summary.book]}-${data?.fiscalYear.year ?? ''}.pdf`);
        this.toast.success(`${LEGAL_BOOK_LABELS[summary.book]} se descargó.`);
        // the history and the next folio changed
        this.typedFolio.update((current) => ({ ...current, [summary.book]: undefined }));
        this.load(false);
        // the server records the export once the file is fully sent, which can be just after the browser has it: ask again
        this.refreshTimer = setTimeout(() => this.load(false), REFRESH_DELAY_MS);
      },
      error: (err: unknown) => {
        this.generating.set(null);
        this.generateError.set(accountingMessage(problemOf(err)));
      },
    });
  }

  private load(showLoading = true) {
    this.request?.unsubscribe();
    if (showLoading) this.state.set('loading');
    this.request = this.api.legalBooks(this.fiscalYearId() ?? undefined).subscribe({
      next: (data) => {
        this.data.set(data);
        this.state.set('ready');
      },
      error: (err: unknown) => this.fail(problemOf(err)),
    });
  }

  private fail(problem: ReturnType<typeof problemOf>) {
    this.errorMessage.set(accountingMessage(problem));
    this.state.set(problem.status === 403 ? 'forbidden' : 'error');
  }
}
