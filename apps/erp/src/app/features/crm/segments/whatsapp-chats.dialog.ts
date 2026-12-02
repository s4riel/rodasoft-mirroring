import { ChangeDetectionStrategy, Component, computed, input, model } from '@angular/core';
import { whatsappLink, type SegmentMember } from '@rodasoft/domain';
import { ButtonComponent, IconComponent, ModalComponent, NoteComponent } from '@rodasoft/ui';

/**
 * "Chats de WhatsApp uno por uno" (HU-CRM-11): the members of a segment that have a WhatsApp number, each with an "Abrir chat" link to `wa.me`.
 * The person writes every message; the system sends nothing (decision #64).
 */
@Component({
  selector: 'rs-whatsapp-chats-dialog',
  imports: [ButtonComponent, IconComponent, ModalComponent, NoteComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './whatsapp-chats.dialog.html',
  styleUrl: './whatsapp-chats.dialog.scss',
})
export class WhatsappChatsDialog {
  readonly open = model(false);
  readonly members = input<readonly SegmentMember[]>([]);

  protected readonly withChat = computed(() =>
    this.members()
      .map((member) => ({ member, link: member.whatsapp ? whatsappLink(member.whatsapp) : null }))
      .filter((item): item is { member: SegmentMember; link: string } => item.link !== null),
  );
  protected readonly without = computed(() => this.members().length - this.withChat().length);
}
