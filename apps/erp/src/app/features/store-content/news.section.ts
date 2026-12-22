import { ChangeDetectionStrategy, Component, computed, signal } from '@angular/core';
import { CONTENT_LIMITS, slugify, youtubeId, type NewsItem } from '@rodasoft/domain';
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
  SkeletonComponent,
  SwitchComponent,
  TextareaDirective,
} from '@rodasoft/ui';
import { ContentList } from './content-list.base';
import { shownDay } from './content-format';
import { ContentImageFieldComponent } from './image-field.component';

const COLUMNS: DocTableColumn[] = [
  { key: 'title', label: 'Título' },
  { key: 'date', label: 'Publicada' },
  { key: 'status', label: 'Estado', type: 'status' },
  { key: 'actions', label: '', type: 'custom', action: true, align: 'end' },
];

const EMPTY = { title: '', slug: '', summary: '', body: '', videoUrl: '', isPublished: false };

@Component({
  selector: 'rs-content-news',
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
    SkeletonComponent,
    SwitchComponent,
    TextareaDirective,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './news.section.html',
  styleUrl: './content.scss',
})
export class NewsSection extends ContentList<NewsItem> {
  protected readonly columns = COLUMNS;
  protected readonly limits = CONTENT_LIMITS;

  protected readonly editing = signal<NewsItem | null>(null);
  protected readonly draft = signal(EMPTY);
  protected readonly image = signal<string | null>(null);
  protected readonly submitted = signal(false);
  protected readonly deleting = signal<NewsItem | null>(null);

  protected readonly address = computed(
    () => `/novedades/${slugify(this.draft().slug || this.draft().title)}`,
  );

  protected readonly errors = computed(() => {
    const errors: { title?: string; summary?: string; body?: string; videoUrl?: string } = {};
    if (!this.submitted()) return errors;
    const d = this.draft();
    if (!d.title.trim()) errors.title = 'Escribe el título.';
    if (!d.summary.trim()) errors.summary = 'Escribe un resumen.';
    if (!d.body.trim()) errors.body = 'Escribe el contenido.';
    if (d.videoUrl.trim() && !youtubeId(d.videoUrl))
      errors.videoUrl = 'Pega la dirección https:// de un video de YouTube.';
    return errors;
  });

  protected readonly rows = computed<DocTableRow[]>(() =>
    this.items().map((post) => ({
      id: post.id,
      label: post.title,
      cells: {
        title: post.title,
        date: post.publishedAt ? shownDay(post.publishedAt) : '—',
        status: post.isPublished
          ? { label: 'Publicada', status: 'success' as const }
          : { label: 'Borrador', status: 'idle' as const },
      },
    })),
  );

  constructor() {
    super();
    this.reload();
  }

  protected load() {
    return this.api.news();
  }

  protected set(key: keyof typeof EMPTY, value: unknown): void {
    this.draft.update((d) => ({ ...d, [key]: value }));
  }

  protected open(post: NewsItem | null): void {
    this.editing.set(post);
    this.draft.set(
      post
        ? {
            title: post.title,
            slug: post.slug,
            summary: post.summary,
            body: post.body,
            videoUrl: post.videoUrl ?? '',
            isPublished: post.isPublished,
          }
        : EMPTY,
    );
    this.image.set(post?.imageFile ?? null);
    this.submitted.set(false);
    this.openForm();
  }

  protected submit(): void {
    if (this.saving()) return;
    this.submitted.set(true);
    if (Object.keys(this.errors()).length) return;
    const d = this.draft();
    this.send(
      this.api.saveNews(this.editing()?.id ?? null, {
        title: d.title.trim(),
        ...(d.slug.trim() ? { slug: d.slug.trim() } : {}),
        summary: d.summary.trim(),
        body: d.body.trim(),
        imageFile: this.image(),
        videoUrl: d.videoUrl.trim() || null,
        isPublished: d.isPublished,
      }),
      'Novedad guardada.',
    );
  }

  protected postOf(id: string): NewsItem | undefined {
    return this.items().find((post) => post.id === id);
  }

  protected menu(post: NewsItem): RowMenuItem[] {
    return [
      { key: 'edit', label: 'Editar', icon: 'edit', testId: `news-edit-${post.slug}` },
      { key: 'delete', label: 'Eliminar', icon: 'trash', danger: true, testId: `news-delete-${post.slug}` },
    ];
  }

  protected onAction(post: NewsItem, key: string): void {
    if (key === 'edit') this.open(post);
    else this.deleting.set(post);
  }

  protected confirmDelete(): void {
    const post = this.deleting();
    this.deleting.set(null);
    if (post) this.remove(this.api.deleteNews(post.id), 'Novedad eliminada.');
  }
}
