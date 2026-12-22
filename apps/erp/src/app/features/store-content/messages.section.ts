import { ChangeDetectionStrategy, Component } from '@angular/core';
import type { ContactMessageItem } from '@rodasoft/domain';
import { ButtonComponent, EmptyStateIllustratedComponent, SkeletonComponent } from '@rodasoft/ui';
import { ContentList } from './content-list.base';
import { shownDay } from './content-format';

@Component({
  selector: 'rs-content-messages',
  imports: [ButtonComponent, EmptyStateIllustratedComponent, SkeletonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './messages.section.html',
  styleUrl: './content.scss',
})
export class MessagesSection extends ContentList<ContactMessageItem> {
  protected readonly day = shownDay;

  constructor() {
    super();
    this.reload();
  }

  protected load() {
    return this.api.messages();
  }
}
