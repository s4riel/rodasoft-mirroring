import { ChangeDetectionStrategy, Component, computed, signal } from '@angular/core';
import { CONTENT_LIMITS, WHATSAPP_PATTERN, type BranchWebItem } from '@rodasoft/domain';
import {
  ButtonComponent,
  DocTableCellDirective,
  DocTableColumn,
  DocTableComponent,
  DocTableRow,
  EmptyStateIllustratedComponent,
  FieldComponent,
  InputDirective,
  ModalComponent,
  NoteComponent,
  RowActionComponent,
  RowMenuItem,
  SkeletonComponent,
  SwitchComponent,
  TextareaDirective,
} from '@rodasoft/ui';
import { ContentList } from './content-list.base';

const COLUMNS: DocTableColumn[] = [
  { key: 'name', label: 'Sucursal' },
  { key: 'address', label: 'Dirección' },
  { key: 'map', label: 'Ubicación' },
  { key: 'status', label: 'En la web', type: 'status' },
  { key: 'actions', label: '', type: 'custom', action: true, align: 'end' },
];

const EMPTY = {
  isVisible: true,
  address: '',
  phone: '',
  latitude: '',
  longitude: '',
  whatsapp: '',
  openingHours: '',
};
const COORDINATE = /^-?\d{1,3}(\.\d{1,6})?$/;

@Component({
  selector: 'rs-content-branches',
  imports: [
    ButtonComponent,
    DocTableCellDirective,
    DocTableComponent,
    EmptyStateIllustratedComponent,
    FieldComponent,
    InputDirective,
    ModalComponent,
    NoteComponent,
    RowActionComponent,
    SkeletonComponent,
    SwitchComponent,
    TextareaDirective,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './branches.section.html',
  styleUrl: './content.scss',
})
export class BranchesWebSection extends ContentList<BranchWebItem> {
  protected readonly columns = COLUMNS;
  protected readonly limits = CONTENT_LIMITS;

  protected readonly editing = signal<BranchWebItem | null>(null);
  protected readonly draft = signal(EMPTY);
  protected readonly submitted = signal(false);

  protected readonly errors = computed(() => {
    const errors: { latitude?: string; longitude?: string; whatsapp?: string } = {};
    if (!this.submitted()) return errors;
    const d = this.draft();
    const latitude = d.latitude.trim();
    const longitude = d.longitude.trim();
    if (latitude && !COORDINATE.test(latitude)) errors.latitude = 'Un número como -17.393500.';
    else if (!latitude && longitude) errors.latitude = 'Falta la latitud.';
    if (longitude && !COORDINATE.test(longitude)) errors.longitude = 'Un número como -66.156800.';
    else if (!longitude && latitude) errors.longitude = 'Falta la longitud.';
    if (d.whatsapp.trim() && !WHATSAPP_PATTERN.test(d.whatsapp.trim()))
      errors.whatsapp = 'Solo números, con el código de país: 591…';
    return errors;
  });

  protected readonly rows = computed<DocTableRow[]>(() =>
    this.items().map((branch) => ({
      id: branch.branchId,
      label: branch.name,
      cells: {
        name: branch.name,
        address: branch.address ?? 'Sin dirección',
        map: branch.latitude ? 'Con coordenadas' : 'Sin coordenadas',
        status: branch.isVisible
          ? { label: 'Visible', status: 'success' as const }
          : { label: 'Oculta', status: 'idle' as const },
      },
    })),
  );

  constructor() {
    super();
    this.reload();
  }

  protected load() {
    return this.api.branches();
  }

  protected set(key: keyof typeof EMPTY, value: unknown): void {
    this.draft.update((d) => ({ ...d, [key]: value }));
  }

  protected open(branch: BranchWebItem): void {
    this.editing.set(branch);
    this.draft.set({
      isVisible: branch.isVisible,
      address: branch.address ?? '',
      phone: branch.phone ?? '',
      latitude: branch.latitude ?? '',
      longitude: branch.longitude ?? '',
      whatsapp: branch.whatsapp ?? '',
      openingHours: branch.openingHours ?? '',
    });
    this.submitted.set(false);
    this.openForm();
  }

  protected submit(): void {
    const branch = this.editing();
    if (this.saving() || !branch) return;
    this.submitted.set(true);
    if (Object.keys(this.errors()).length) return;
    const d = this.draft();
    const value = (text: string) => text.trim() || null;
    this.send(
      this.api.saveBranch(branch.branchId, {
        isVisible: d.isVisible,
        address: value(d.address),
        phone: value(d.phone),
        latitude: value(d.latitude),
        longitude: value(d.longitude),
        whatsapp: value(d.whatsapp),
        openingHours: value(d.openingHours),
      }),
      'Sucursal guardada.',
    );
  }

  protected branchOf(id: string): BranchWebItem | undefined {
    return this.items().find((branch) => branch.branchId === id);
  }

  protected menu(branch: BranchWebItem): RowMenuItem[] {
    return [{ key: 'edit', label: 'Editar', icon: 'edit', testId: `web-branch-edit-${branch.code}` }];
  }
}
