import { Directive, inject, input, TemplateRef } from '@angular/core';
import { TreeTableNode } from './tree-table.component';

/** Template of a `custom` column: `<ng-template rsTreeCell="actions" let-row>…</ng-template>` inside `<rs-tree-table>`. */
@Directive({ selector: 'ng-template[rsTreeCell]' })
export class TreeTableCellDirective {
  readonly key = input.required<string>({ alias: 'rsTreeCell' });
  readonly template = inject<TemplateRef<{ $implicit: TreeTableNode }>>(TemplateRef);
}
