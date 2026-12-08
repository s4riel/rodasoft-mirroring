import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { whatsappLink, type ActivityItem, type CustomerContactItem, type CustomerHistoryItem, type CustomerOverview, type Page } from '@rodasoft/domain';
import {
  AvatarComponent,
  ButtonComponent,
  CanDirective,
  DataFieldComponent,
  DocTableColumn,
  DocTableComponent,
  DocTableRow,
  EmptyStateIllustratedComponent,
  FileDropzoneComponent,
  FileItemComponent,
  IconComponent,
  KpiCardComponent,
  ModalComponent,
  NoteComponent,
  PageHeaderComponent,
  PaginationComponent,
  RowActionComponent,
  SkeletonComponent,
  StatusPillComponent,
  TabComponent,
  RS_PERMISSIONS,
  TabsComponent,
  ToastOutletComponent,
  ToastService,
} from '@rodasoft/ui';
import type { RowMenuItem } from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { saveBlob } from '../../../core/file-download';
import { ActivityDialog } from '../activities/activity.dialog';
import { CrmApi } from '../crm-api.service';
import { ACTIVITY_LABEL, CREDIT_STATUS_PILLS, crmMessage, discountText, formatBs, formatDateTime, formatDay, initialsOf, termText } from '../crm-format';
import { ContactFormDialog } from './contact-form.dialog';

type Tab = 'summary' | 'documents' | 'credit' | 'contacts';

const HISTORY_PAGE_SIZE = 10;
const DOCUMENT_COLUMNS: DocTableColumn[] = [
  { key: 'number', label: 'Documento', type: 'code', width: '10rem' },
  { key: 'kind', label: 'Tipo', width: '8rem' },
  { key: 'day', label: 'Fecha', width: '8rem' },
  { key: 'due', label: 'Venc.', width: '8rem' },
  { key: 'total', label: 'Total', type: 'number', width: '9rem' },
  { key: 'status', label: 'Estado', type: 'status', width: '10rem' },
];
const KIND_LABEL = { SALE: 'Venta', INVOICE: 'Factura', QUOTE: 'Cotización' } as const;
const DOCUMENT_STATUS: Record<string, { label: string; status: 'success' | 'warning' | 'danger' | 'idle' | 'info' }> = {
  COMPLETED: { label: 'Completada', status: 'success' },
  CANCELLATION_PENDING: { label: 'Anulación pendiente', status: 'warning' },
  CANCELLED: { label: 'Anulada', status: 'danger' },
  VALID: { label: 'Válida', status: 'success' },
  PENDING: { label: 'No facturada', status: 'warning' },
  SENDING: { label: 'Enviando', status: 'info' },
  REJECTED: { label: 'Rechazada', status: 'danger' },
  CANCELLATION: { label: 'Anulación', status: 'warning' },
  DRAFT: { label: 'Borrador', status: 'idle' },
  SENT: { label: 'Enviada', status: 'info' },
  ACCEPTED: { label: 'Aceptada', status: 'success' },
  EXPIRED: { label: 'Vencida', status: 'danger' },
};

/**
 * CR-03 · The 360° view of a customer (HU-CRM-08): "Resumen" (the year in Bs, the balance, tax data, commercial conditions, recent documents,
 * the files and who created and edited it), "Compras y documentos", "Saldo y crédito" and "Contactos" (HU-CRM-07). From here a seller starts a new
 * quote or registers an activity.
 */
@Component({
  selector: 'rs-crm-customer-detail-page',
  imports: [
    ActivityDialog,
    AvatarComponent,
    ButtonComponent,
    CanDirective,
    ContactFormDialog,
    DataFieldComponent,
    DocTableComponent,
    EmptyStateIllustratedComponent,
    FileDropzoneComponent,
    FileItemComponent,
    IconComponent,
    KpiCardComponent,
    ModalComponent,
    NoteComponent,
    PageHeaderComponent,
    PaginationComponent,
    RowActionComponent,
    SkeletonComponent,
    StatusPillComponent,
    TabComponent,
    TabsComponent,
    ToastOutletComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './customer-detail.page.html',
  styleUrl: './customer-detail.page.scss',
})
export class CrmCustomerDetailPage {
  private readonly api = inject(CrmApi);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);

  protected readonly customerId = this.route.snapshot.paramMap.get('id') as string;
  protected readonly documentColumns = DOCUMENT_COLUMNS;
  protected readonly pills = CREDIT_STATUS_PILLS;
  protected readonly activityLabels = ACTIVITY_LABEL;
  protected readonly formatBs = formatBs;
  protected readonly formatDay = formatDay;
  protected readonly formatDateTime = formatDateTime;
  protected readonly discountText = discountText;
  protected readonly termText = termText;

  protected readonly tab = signal<Tab>('summary');
  protected readonly state = signal<'loading' | 'ready' | 'error' | 'forbidden'>('loading');
  protected readonly errorMessage = signal('');
  protected readonly overview = signal<CustomerOverview | null>(null);
  protected readonly contacts = signal<CustomerContactItem[]>([]);
  protected readonly history = signal<Page<CustomerHistoryItem> | null>(null);
  protected readonly historyPage = signal(1);
  protected readonly activities = signal<ActivityItem[]>([]);
  protected readonly uploading = signal(false);

  protected readonly contactOpen = signal(false);
  protected readonly editingContact = signal<CustomerContactItem | null>(null);
  protected readonly activityOpen = signal(false);
  protected readonly statusOpen = signal(false);
  protected readonly changingStatus = signal(false);

  protected readonly customer = computed(() => this.overview()?.customer ?? null);
  protected readonly breadcrumbs = computed(() => [{ label: 'Inicio', link: '/' }, { label: 'CRM', link: '/crm' }, { label: 'Clientes', link: '/crm/customers' }, { label: this.customer()?.name ?? 'Cliente' }]);
  protected readonly subtitle = computed(() => {
    const customer = this.customer();
    if (!customer) return '';
    return [customer.code, customer.sectorName, `NIT ${customer.documentNumber}`, `cliente desde ${formatDay(customer.createdAt.slice(0, 10))}`].filter(Boolean).join(' · ');
  });
  protected readonly historyRows = computed<DocTableRow[]>(() =>
    (this.history()?.items ?? []).map((item) => ({
      id: `${item.kind}-${item.id}`,
      label: item.number,
      cells: {
        number: item.number,
        kind: KIND_LABEL[item.kind],
        day: formatDay(item.day),
        due: formatDay(item.dueDay),
        total: formatBs(item.total),
        status: DOCUMENT_STATUS[item.status] ?? { label: item.status, status: 'idle' as const },
      },
    })),
  );
  protected readonly historyPageCount = computed(() => Math.max(1, Math.ceil((this.history()?.total ?? 0) / HISTORY_PAGE_SIZE)));
  protected readonly recentRows = computed<DocTableRow[]>(() =>
    (this.overview()?.recentDocuments ?? []).map((item) => ({
      id: `${item.kind}-${item.id}`,
      label: item.number,
      cells: { number: item.number, kind: KIND_LABEL[item.kind], day: formatDay(item.day), due: formatDay(item.dueDay), total: formatBs(item.total), status: DOCUMENT_STATUS[item.status] ?? { label: item.status, status: 'idle' as const } },
    })),
  );

  constructor() {
    this.load();
  }

  protected load() {
    this.state.set('loading');
    this.api.overview(this.customerId).subscribe({
      next: (overview) => {
        this.overview.set(overview);
        this.state.set('ready');
      },
      error: (err: unknown) => {
        const problem = problemOf(err);
        this.errorMessage.set(crmMessage(problem));
        this.state.set(problem.status === 403 ? 'forbidden' : 'error');
      },
    });
    this.loadContacts();
    // the history of activities only shows to who follows up customers: a missing permission is not an error here
    this.api.activityHistory({ customerId: this.customerId }).subscribe({ next: (items) => this.activities.set(items.slice(0, 5)), error: () => this.activities.set([]) });
  }

  private loadContacts() {
    this.api.contacts(this.customerId).subscribe({ next: (contacts) => this.contacts.set(contacts), error: () => this.contacts.set([]) });
  }

  protected setTab(value: unknown) {
    const tab = String(value) as Tab;
    this.tab.set(tab);
    if (tab === 'documents' && !this.history()) this.loadHistory(1);
  }

  protected loadHistory(page: number) {
    this.historyPage.set(page);
    this.api.history(this.customerId, page, HISTORY_PAGE_SIZE).subscribe({ next: (history) => this.history.set(history), error: (err: unknown) => this.toast.danger(crmMessage(problemOf(err))) });
  }

  // ── Contacts ──

  protected newContact() {
    this.editingContact.set(null);
    this.contactOpen.set(true);
  }

  protected readonly permissions = inject(RS_PERMISSIONS);
  protected readonly canManage = computed(() => this.permissions().has('crm.customers.manage'));

  protected contactMenu(contact: CustomerContactItem): RowMenuItem[] {
    const items: RowMenuItem[] = [];
    if (contact.whatsapp && whatsappLink(contact.whatsapp)) items.push({ key: 'whatsapp', label: 'Abrir WhatsApp', icon: 'whatsapp' });
    if (contact.email) items.push({ key: 'mail', label: 'Escribir correo', icon: 'mail' });
    if (this.canManage()) {
      items.push({ key: 'edit', label: 'Editar', icon: 'edit' });
      if (!contact.isPrimary) items.push({ key: 'primary', label: 'Marcar como principal', icon: 'check' });
      items.push({ key: 'delete', label: 'Eliminar', icon: 'trash' });
    }
    return items;
  }

  protected onContactAction(contact: CustomerContactItem, key: string) {
    if (key === 'whatsapp') {
      const link = whatsappLink(contact.whatsapp ?? '');
      if (link) window.open(link, '_blank', 'noopener');
    }
    if (key === 'mail') window.location.href = `mailto:${contact.email}`;
    if (key === 'edit') {
      this.editingContact.set(contact);
      this.contactOpen.set(true);
    }
    if (key === 'primary') this.api.setPrimaryContact(this.customerId, contact.id).subscribe({ next: () => this.loadContacts(), error: (err: unknown) => this.toast.danger(crmMessage(problemOf(err))) });
    if (key === 'delete') {
      this.api.removeContact(this.customerId, contact.id).subscribe({
        next: () => {
          this.toast.success('Contacto eliminado.');
          this.loadContacts();
        },
        error: (err: unknown) => this.toast.danger(crmMessage(problemOf(err))),
      });
    }
  }

  protected contactSaved() {
    this.loadContacts();
    this.toast.success('Contacto guardado.');
  }

  // ── Files ──

  protected upload(files: File[]) {
    const file = files[0];
    if (!file || this.uploading()) return;
    this.uploading.set(true);
    this.api.uploadFile(this.customerId, file).subscribe({
      next: () => {
        this.uploading.set(false);
        this.toast.success('Archivo subido.');
        this.load();
      },
      error: (err: unknown) => {
        this.uploading.set(false);
        this.toast.danger(crmMessage(problemOf(err)));
      },
    });
  }

  protected download(fileId: string, name: string) {
    this.api.downloadFile(this.customerId, fileId).subscribe({ next: (blob) => saveBlob(blob, name), error: (err: unknown) => this.toast.danger(crmMessage(problemOf(err))) });
  }

  protected removeFile(fileId: string) {
    this.api.removeFile(this.customerId, fileId).subscribe({
      next: () => {
        this.toast.success('Archivo eliminado.');
        this.load();
      },
      error: (err: unknown) => this.toast.danger(crmMessage(problemOf(err))),
    });
  }

  // ── Actions ──

  protected newQuote() {
    void this.router.navigate(['/sales/quotes/new'], { queryParams: { customerId: this.customerId } });
  }

  protected openStatement() {
    void this.router.navigate(['/accounting/customers', this.customerId, 'statement']);
  }

  protected edit() {
    void this.router.navigate(['/crm/customers', this.customerId, 'edit']);
  }

  protected editCredit() {
    void this.router.navigate(['/crm/credits', this.customerId]);
  }

  protected activitySaved() {
    this.toast.success('Actividad registrada.');
    this.load();
  }

  protected confirmStatus() {
    const customer = this.customer();
    if (!customer || this.changingStatus()) return;
    this.changingStatus.set(true);
    const request = customer.status === 'ACTIVE' ? this.api.deactivateCustomer(this.customerId) : this.api.reactivateCustomer(this.customerId);
    request.subscribe({
      next: (saved) => {
        this.changingStatus.set(false);
        this.statusOpen.set(false);
        this.toast.success(saved.status === 'ACTIVE' ? 'Cliente reactivado.' : 'Cliente desactivado: conserva su historial y ya no aparece en el punto de venta.');
        this.load();
      },
      error: (err: unknown) => {
        this.changingStatus.set(false);
        this.toast.danger(crmMessage(problemOf(err)));
      },
    });
  }

  protected initials(name: string): string {
    return initialsOf(name);
  }

  protected fileSize(bytes: number): string {
    return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  }
}
