import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import type { ImportFileDetail } from '@rodasoft/domain';
import { ButtonComponent, EmptyStateIllustratedComponent, ReceiptComponent, SkeletonComponent } from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { importDocument, purchasingMessage } from '../purchasing-format';
import { ImportsApi } from './imports-api.service';

type LoadState = 'loading' | 'ready' | 'forbidden' | 'error';

/**
 * The printed copy of an import file (CO-14 "Imprimir"), opened in its own tab. It draws the products and the costs with `rs-receipt` on
 * letter paper and opens the print dialog, where the user picks "Guardar como PDF". Outside the ERP shell.
 */
@Component({
  selector: 'rs-import-print-page',
  imports: [ButtonComponent, EmptyStateIllustratedComponent, ReceiptComponent, SkeletonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './import-print.page.html',
  styleUrl: './import-print.page.scss',
})
export class ImportPrintPage implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly api = inject(ImportsApi);
  private readonly doc = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly state = signal<LoadState>('loading');
  protected readonly file = signal<ImportFileDetail | null>(null);
  protected readonly errorText = signal('');
  protected readonly document = computed(() => {
    const file = this.file();
    return file ? importDocument(file) : null;
  });

  ngOnInit() {
    this.load();
  }

  protected load() {
    this.state.set('loading');
    this.api
      .detail(this.route.snapshot.paramMap.get('id') ?? '')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (file) => {
          this.file.set(file);
          this.state.set('ready');
          // the file is drawn before the print dialog opens
          setTimeout(() => this.print());
        },
        error: (err: unknown) => {
          const problem = problemOf(err);
          this.errorText.set(purchasingMessage(problem));
          this.state.set(problem.status === 403 ? 'forbidden' : 'error');
        },
      });
  }

  protected print() {
    this.doc.defaultView?.print();
  }
}
