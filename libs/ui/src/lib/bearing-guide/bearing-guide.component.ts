import { booleanAttribute, ChangeDetectionStrategy, Component, type ElementRef, inject, input, signal, viewChild } from '@angular/core';
import { Router } from '@angular/router';
import { parseMeasureInput, searchMeasures } from '@rodasoft/domain';
import { BearingDiagramComponent, type BearingMeasure } from '../bearing-diagram/bearing-diagram.component';
import { ButtonComponent } from '../button/button.component';
import { IconComponent } from '../icon/icon.component';
import { NgTemplateOutlet } from '@angular/common';

let nextId = 0;

/**
 * "Encuentra tu rodamiento": three ways in — I have the code, I have the part, I do not know. The ways are radio buttons switched by
 * CSS and the searches are GET forms, so it works in the server-rendered page before (or without) JavaScript. `compact` shows only a
 * button that opens the guide in a dialog, for pages where it must not push the content down.
 */
@Component({
  selector: 'rs-bearing-guide',
  imports: [NgTemplateOutlet, BearingDiagramComponent, ButtonComponent, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.compact]': 'compact()' },
  templateUrl: './bearing-guide.component.html',
  styleUrl: './bearing-guide.component.scss',
})
export class BearingGuideComponent {
  private readonly router = inject(Router);

  /** `wa.me` link with its message; a link cannot attach the photo, so the text asks the buyer to add it */
  readonly whatsappHref = input.required<string>();
  readonly compact = input(false, { transform: booleanAttribute });
  readonly triggerLabel = input('Ayuda para elegir');
  readonly heading = input('Encuentra tu rodamiento');

  protected readonly uid = `rs-guide-${nextId++}`;
  protected readonly focused = signal<BearingMeasure | null>(null);
  protected readonly values = signal<Record<BearingMeasure, string>>({ d: '', D: '', B: '' });
  protected readonly invalid = signal(false);
  private readonly dialog = viewChild<ElementRef<HTMLDialogElement>>('dialog');

  protected readonly measures = [
    { key: 'd', name: 'Interior', hint: 'Por dentro del agujero' },
    { key: 'D', name: 'Exterior', hint: 'De borde a borde' },
    { key: 'B', name: 'Ancho', hint: 'El grosor' },
  ] as const;

  protected type(key: BearingMeasure, value: string): void {
    this.values.update((all) => ({ ...all, [key]: value }));
    this.invalid.set(false);
  }

  protected searchCode(event: Event, code: string): void {
    event.preventDefault();
    const q = code.trim();
    if (!q) return;
    this.close();
    void this.router.navigate(['/buscar'], { queryParams: { q } });
  }

  protected searchSize(event: Event): void {
    event.preventDefault();
    const text = this.values();
    const sizes = searchMeasures({ d: parseMeasureInput(text.d), D: parseMeasureInput(text.D), B: parseMeasureInput(text.B) });
    const unreadable = this.measures.some(({ key }) => text[key].trim() !== '' && parseMeasureInput(text[key]) === null);
    if (unreadable || !Object.keys(sizes).length) {
      this.invalid.set(true);
      return;
    }
    this.close();
    void this.router.navigate(['/productos'], { queryParams: sizes });
  }

  protected open(): void {
    this.dialog()?.nativeElement.showModal();
  }

  protected close(): void {
    this.dialog()?.nativeElement.close?.();
  }

  /** A click on the dialog itself (not on its content) is a click on the backdrop. */
  protected backdrop(event: MouseEvent): void {
    if (event.target === this.dialog()?.nativeElement) this.close();
  }
}
