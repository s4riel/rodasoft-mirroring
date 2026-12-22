import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import type { ContentBlock } from '@rodasoft/domain';

/** Long-form text of the site (news, policies): headings, paragraphs and lists, always rendered as text. */
@Component({
  selector: 'rs-content-blocks',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './content-blocks.component.html',
  styleUrl: './content-blocks.component.scss',
})
export class ContentBlocksComponent {
  readonly blocks = input.required<readonly ContentBlock[]>();
}
