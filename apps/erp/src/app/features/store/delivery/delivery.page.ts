import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import type { PickupPointRow, ShippingZoneRow } from '@rodasoft/domain';
import {
  ButtonComponent,
  DocTableCellDirective,
  DocTableColumn,
  DocTableComponent,
  DocTableRow,
  EmptyStateIllustratedComponent,
  FieldComponent,
  IconComponent,
  InputDirective,
  ModalComponent,
  NoteComponent,
  NumericInputDirective,
  PageHeaderComponent,
  RowActionComponent,
  RowMenuItem,
  SkeletonComponent,
  SwitchComponent,
  TextareaDirective,
  ToastService,
} from '@rodasoft/ui';
import { forkJoin, Observable } from 'rxjs';
import { problemOf } from '../../../core/api-error';
import { StoreApi } from '../store-api.service';
import { formatBs, storeMessage } from '../store-format';

const ZONE_COLUMNS: DocTableColumn[] = [
  { key: 'name', label: 'Zona' },
  { key: 'city', label: 'Ciudad' },
  { key: 'cost', label: 'Costo', type: 'number' },
  { key: 'status', label: 'Estado', type: 'status' },
  { key: 'actions', label: '', type: 'custom', action: true, align: 'end' },
];

const POINT_COLUMNS: DocTableColumn[] = [
  { key: 'name', label: 'Sucursal' },
  { key: 'address', label: 'Dirección' },
  { key: 'hours', label: 'Horario' },
  { key: 'status', label: 'Retiro', type: 'status' },
  { key: 'actions', label: '', type: 'custom', action: true, align: 'end' },
];

interface ZoneDraft {
  name: string;
  city: string;
  cost: string;
  description: string;
  isActive: boolean;
}
const EMPTY_ZONE: ZoneDraft = { name: '', city: '', cost: '', description: '', isActive: true };
const AMOUNT = /^\d{1,8}([.,]\d{1,2})?$/;

interface PointDraft {
  enabled: boolean;
  openingHours: string;
  instructions: string;
}

/** HU-TIE-05 · where the store ships to and what it costs, and the branches where a buyer can pick up. */
@Component({
  selector: 'rs-store-delivery-page',
  imports: [
    ButtonComponent,
    DocTableCellDirective,
    DocTableComponent,
    EmptyStateIllustratedComponent,
    FieldComponent,
    IconComponent,
    InputDirective,
    ModalComponent,
    NoteComponent,
    NumericInputDirective,
    PageHeaderComponent,
    RowActionComponent,
    SkeletonComponent,
    SwitchComponent,
    TextareaDirective,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './delivery.page.html',
  styleUrl: '../../settings/settings-list.scss',
})
export class DeliveryPage {
  private readonly api = inject(StoreApi);
  private readonly toast = inject(ToastService);

  protected readonly breadcrumbs = [{ label: 'Inicio', link: '/' }, { label: 'Tienda en línea', link: '/store' }, { label: 'Envíos y retiro' }];
  protected readonly zoneColumns = ZONE_COLUMNS;
  protected readonly pointColumns = POINT_COLUMNS;
  protected readonly state = signal<'loading' | 'ready' | 'error' | 'forbidden'>('loading');
  protected readonly errorMessage = signal('');
  protected readonly zones = signal<readonly ShippingZoneRow[]>([]);
  protected readonly points = signal<readonly PickupPointRow[]>([]);

  protected readonly zoneOpen = signal(false);
  protected readonly zoneId = signal<string | null>(null);
  protected readonly zone = signal<ZoneDraft>(EMPTY_ZONE);
  protected readonly pointOpen = signal(false);
  protected readonly point = signal<PickupPointRow | null>(null);
  protected readonly pointDraft = signal<PointDraft>({ enabled: false, openingHours: '', instructions: '' });
  protected readonly deleting = signal<ShippingZoneRow | null>(null);
  protected readonly deleteOpen = signal(false);
  protected readonly submitted = signal(false);
  protected readonly saving = signal(false);
  protected readonly submitError = signal<string | null>(null);

  protected readonly zoneErrors = computed(() => {
    const errors: Partial<Record<keyof ZoneDraft, string>> = {};
    if (!this.submitted()) return errors;
    const draft = this.zone();
    if (!draft.name.trim()) errors.name = 'Escribe el nombre de la zona.';
    if (!draft.city.trim()) errors.city = 'Escribe la ciudad.';
    if (draft.cost.trim() && !AMOUNT.test(draft.cost.trim())) errors.cost = 'Escribe un monto, con hasta dos decimales.';
    return errors;
  });

  protected readonly zoneRows = computed<DocTableRow[]>(() =>
    this.zones().map((zone) => ({
      id: zone.id,
      label: zone.name,
      cells: {
        name: zone.name,
        city: zone.city,
        cost: zone.cost === null ? 'A coordinar' : formatBs(zone.cost),
        status: zone.isActive ? { label: 'Activa', status: 'success' as const } : { label: 'Inactiva', status: 'idle' as const },
      },
    })),
  );
  protected readonly pointRows = computed<DocTableRow[]>(() =>
    this.points().map((point) => ({
      id: point.branchId,
      label: point.branchName,
      cells: {
        name: point.branchName,
        address: point.address ?? '—',
        hours: point.openingHours ?? '—',
        status: point.enabled ? { label: 'Se retira aquí', status: 'success' as const } : { label: 'No', status: 'idle' as const },
      },
    })),
  );

  protected readonly zoneMenu: RowMenuItem[] = [
    { key: 'edit', label: 'Editar', icon: 'edit', testId: 'zone-edit' },
    { key: 'delete', label: 'Eliminar', icon: 'trash', danger: true, testId: 'zone-delete' },
  ];

  constructor() {
    this.reload();
  }

  protected reload() {
    this.state.set('loading');
    forkJoin({ zones: this.api.zones(), points: this.api.pickupPoints() }).subscribe({
      next: ({ zones, points }) => {
        this.zones.set(zones);
        this.points.set(points);
        this.state.set('ready');
      },
      error: (err: unknown) => {
        const problem = problemOf(err);
        this.errorMessage.set(storeMessage(problem));
        this.state.set(problem.status === 403 ? 'forbidden' : 'error');
      },
    });
  }

  protected pointOf(id: string): PickupPointRow | undefined {
    return this.points().find((point) => point.branchId === id);
  }

  protected zoneOf(id: string): ShippingZoneRow | undefined {
    return this.zones().find((zone) => zone.id === id);
  }

  protected openZone(zone: ShippingZoneRow | null) {
    this.zoneId.set(zone?.id ?? null);
    this.zone.set(
      zone
        ? { name: zone.name, city: zone.city, cost: zone.cost ?? '', description: zone.description ?? '', isActive: zone.isActive }
        : EMPTY_ZONE,
    );
    this.resetForm();
    this.zoneOpen.set(true);
  }

  protected onZoneAction(zone: ShippingZoneRow, key: string) {
    if (key === 'edit') this.openZone(zone);
    else if (key === 'delete') {
      this.deleting.set(zone);
      this.resetForm();
      this.deleteOpen.set(true);
    }
  }

  protected setZone<K extends keyof ZoneDraft>(key: K, value: ZoneDraft[K]) {
    this.zone.update((draft) => ({ ...draft, [key]: value }));
  }

  protected saveZone() {
    if (this.saving()) return;
    this.submitted.set(true);
    if (Object.keys(this.zoneErrors()).length) return;
    const draft = this.zone();
    const id = this.zoneId();
    const request = this.api.saveZone(id, {
      name: draft.name.trim(),
      city: draft.city.trim(),
      cost: draft.cost.trim() ? draft.cost.trim().replace(',', '.') : null,
      description: draft.description.trim() || null,
      isActive: draft.isActive,
      sortOrder: id ? (this.zoneOf(id)?.sortOrder ?? 0) : 0,
    });
    this.run(request, id ? 'Zona actualizada.' : 'Zona creada.', () => this.zoneOpen.set(false));
  }

  protected deleteZone() {
    const zone = this.deleting();
    if (!zone || this.saving()) return;
    this.run(this.api.deleteZone(zone.id), 'Zona eliminada.', () => this.deleteOpen.set(false));
  }

  protected openPoint(point: PickupPointRow) {
    this.point.set(point);
    this.pointDraft.set({ enabled: point.enabled, openingHours: point.openingHours ?? '', instructions: point.instructions ?? '' });
    this.resetForm();
    this.pointOpen.set(true);
  }

  protected setPoint<K extends keyof PointDraft>(key: K, value: PointDraft[K]) {
    this.pointDraft.update((draft) => ({ ...draft, [key]: value }));
  }

  protected savePoint() {
    const point = this.point();
    if (!point || this.saving()) return;
    const draft = this.pointDraft();
    const request = this.api.savePickupPoint(point.branchId, {
      enabled: draft.enabled,
      openingHours: draft.openingHours.trim() || null,
      instructions: draft.instructions.trim() || null,
    });
    this.run(request, 'Punto de retiro actualizado.', () => this.pointOpen.set(false));
  }

  private resetForm() {
    this.submitted.set(false);
    this.saving.set(false);
    this.submitError.set(null);
  }

  private run(request: Observable<unknown>, message: string, close: () => void) {
    this.saving.set(true);
    this.submitError.set(null);
    request.subscribe({
      next: () => {
        this.saving.set(false);
        close();
        this.toast.success(message);
        this.reload();
      },
      error: (err: unknown) => {
        this.saving.set(false);
        this.submitError.set(storeMessage(problemOf(err)));
      },
    });
  }
}
