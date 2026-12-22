import { ChangeDetectionStrategy, Component, computed, signal } from '@angular/core';
import {
  BANNER_PLACEMENTS,
  CONTENT_LIMITS,
  isSafeLink,
  type BannerItem,
  type BannerPlacement,
} from '@rodasoft/domain';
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
  RowActionComponent,
  RowMenuItem,
  SelectComponent,
  SkeletonComponent,
  SwitchComponent,
} from '@rodasoft/ui';
import { ContentList } from './content-list.base';
import { dayEnd, dayStart, laPazDay } from './content-format';
import { ContentImageFieldComponent } from './image-field.component';

export const PLACEMENT_LABELS: Record<BannerPlacement, string> = {
  HOME: 'Inicio',
  NEWS: 'Novedades',
  ABOUT: 'Nosotros',
};

const COLUMNS: DocTableColumn[] = [
  { key: 'title', label: 'Título' },
  { key: 'placement', label: 'Página' },
  { key: 'order', label: 'Orden', type: 'number' },
  { key: 'status', label: 'Estado', type: 'status' },
  { key: 'actions', label: '', type: 'custom', action: true, align: 'end' },
];

const EMPTY = {
  placement: 'NEWS' as BannerPlacement,
  title: '',
  subtitle: '',
  linkUrl: '',
  linkLabel: '',
  sortOrder: '0',
  from: '',
  to: '',
  isPublished: false,
};

@Component({
  selector: 'rs-content-banners',
  imports: [
    ButtonComponent,
    ContentImageFieldComponent,
    DocTableCellDirective,
    DocTableComponent,
    EmptyStateIllustratedComponent,
    FieldComponent,
    IconComponent,
    InputDirective,
    ModalComponent,
    NoteComponent,
    RowActionComponent,
    SelectComponent,
    SkeletonComponent,
    SwitchComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './banners.section.html',
  styleUrl: './content.scss',
})
export class BannersSection extends ContentList<BannerItem> {
  protected readonly columns = COLUMNS;
  protected readonly limits = CONTENT_LIMITS;
  protected readonly placements = BANNER_PLACEMENTS.map((value) => ({
    value,
    label: PLACEMENT_LABELS[value],
  }));

  protected readonly editing = signal<BannerItem | null>(null);
  protected readonly draft = signal(EMPTY);
  protected readonly image = signal<string | null>(null);
  protected readonly submitted = signal(false);

  protected readonly errors = computed(() => {
    const errors: { title?: string; linkUrl?: string } = {};
    if (!this.submitted()) return errors;
    const d = this.draft();
    if (!d.title.trim()) errors.title = 'Escribe el título.';
    if (d.linkUrl.trim() && !isSafeLink(d.linkUrl.trim()))
      errors.linkUrl = 'Usa una ruta del sitio (/productos) o una dirección https://.';
    return errors;
  });

  protected readonly rows = computed<DocTableRow[]>(() =>
    this.items().map((banner) => ({
      id: banner.id,
      label: banner.title,
      cells: {
        title: banner.title,
        placement: PLACEMENT_LABELS[banner.placement],
        order: banner.sortOrder,
        status: banner.isPublished
          ? { label: 'Publicado', status: 'success' as const }
          : { label: 'Borrador', status: 'idle' as const },
      },
    })),
  );

  constructor() {
    super();
    this.reload();
  }

  protected load() {
    return this.api.banners();
  }

  protected set(key: keyof typeof EMPTY, value: unknown): void {
    this.draft.update((d) => ({ ...d, [key]: value }));
  }

  protected open(banner: BannerItem | null): void {
    this.editing.set(banner);
    this.draft.set(
      banner
        ? {
            placement: banner.placement,
            title: banner.title,
            subtitle: banner.subtitle ?? '',
            linkUrl: banner.linkUrl ?? '',
            linkLabel: banner.linkLabel ?? '',
            sortOrder: String(banner.sortOrder),
            from: laPazDay(banner.startsAt),
            to: laPazDay(banner.endsAt),
            isPublished: banner.isPublished,
          }
        : EMPTY,
    );
    this.image.set(banner?.imageFile ?? null);
    this.submitted.set(false);
    this.openForm();
  }

  protected submit(): void {
    if (this.saving()) return;
    this.submitted.set(true);
    if (Object.keys(this.errors()).length) return;
    const d = this.draft();
    this.send(
      this.api.saveBanner(this.editing()?.id ?? null, {
        placement: d.placement,
        title: d.title.trim(),
        subtitle: d.subtitle.trim() || null,
        imageFile: this.image(),
        linkUrl: d.linkUrl.trim() || null,
        linkLabel: d.linkLabel.trim() || null,
        sortOrder: Math.min(999, Math.max(0, Math.trunc(Number(d.sortOrder) || 0))),
        isPublished: d.isPublished,
        startsAt: dayStart(d.from),
        endsAt: dayEnd(d.to),
      }),
      'Banner guardado.',
    );
  }

  protected bannerOf(id: string): BannerItem | undefined {
    return this.items().find((banner) => banner.id === id);
  }

  protected menu(banner: BannerItem): RowMenuItem[] {
    return [
      { key: 'edit', label: 'Editar', icon: 'edit', testId: `banner-edit-${banner.id}` },
      { key: 'delete', label: 'Eliminar', icon: 'trash', danger: true, testId: `banner-delete-${banner.id}` },
    ];
  }

  protected readonly deleting = signal<BannerItem | null>(null);

  protected onAction(banner: BannerItem, key: string): void {
    if (key === 'edit') this.open(banner);
    else this.deleting.set(banner);
  }

  protected confirmDelete(): void {
    const banner = this.deleting();
    this.deleting.set(null);
    if (banner) this.remove(this.api.deleteBanner(banner.id), 'Banner eliminado.');
  }
}
