import { afterEveryRender, ChangeDetectionStrategy, Component, computed, ElementRef, input, signal, viewChild } from '@angular/core';
import { IconComponent } from '../icon/icon.component';
import { BreadcrumbComponent, BreadcrumbItem } from '../breadcrumb/breadcrumb.component';

/** Kept for backwards compatibility: same shape as `BreadcrumbItem`. */
export type Breadcrumb = BreadcrumbItem;

export type PageHeaderType = 'list' | 'detail' | 'form' | 'list-import';

/**
 * Figma: PageHeader Type=List|Detail|Form|ListImport: breadcrumb, title (display/h3), description and actions.
 * The Type decides which buttons the screen projects into `[rsActions]`:
 * List: Export + primary action; Detail: status pill in `[rsStatus]` + actions; Form: Cancel + Save;
 * ListImport: Import + Export + New. The component only provides the slots and the `data-type` hook.
 * Responsive: the primary action stays in `[rsActions]`; secondary ones go in `[rsActionsMore]` and, below `md`, collapse behind a ⋯ button
 * (`moreLabel`) that opens them as a menu. The title uses the fluid type scale.
 */
@Component({
  selector: 'rs-page-header',
  imports: [BreadcrumbComponent, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[attr.data-type]': 'type()', '(document:keydown.escape)': 'closeMore()', '(click)': 'onHostClick($event)' },
  templateUrl: './page-header.component.html',
  styleUrl: './page-header.component.scss',
})
export class PageHeaderComponent {
  readonly title = input.required<string>();
  /** Figma `Description`. */
  readonly description = input('');
  /** @deprecated use `description`. */
  readonly subtitle = input('');
  readonly breadcrumbs = input<readonly BreadcrumbItem[]>([]);
  /** Accessible name of the breadcrumb landmark. */
  readonly breadcrumbLabel = input('');
  /** Figma `Type`. */
  readonly type = input<PageHeaderType>('list');

  /** Accessible name of the ⋯ button that holds the secondary actions below `md`. */
  readonly moreLabel = input('');

  protected readonly moreOpen = signal(false);
  private readonly moreSlot = viewChild<ElementRef<HTMLElement>>('more');
  /** The toggle exists only when the screen projects secondary actions into `[rsActionsMore]`. */
  protected readonly hasMore = signal(false);

  constructor() {
    afterEveryRender(() => this.hasMore.set((this.moreSlot()?.nativeElement.childElementCount ?? 0) > 0));
  }

  protected toggleMore(): void {
    this.moreOpen.update((v) => !v);
  }

  /** Choosing an action of the menu (or tapping outside it) closes it. */
  protected onHostClick(event: Event): void {
    if (!this.moreOpen()) return;
    const target = event.target as HTMLElement;
    if (!target.closest('.more-toggle') && (target.closest('.more') ? target.closest('button, a') : true)) this.closeMore();
  }

  protected closeMore(): void {
    this.moreOpen.set(false);
  }

  protected readonly text = computed(() => this.description() || this.subtitle());
}
