import { ChangeDetectionStrategy, Component, effect, inject, input, model, signal, untracked } from '@angular/core';
import { bccMailto, type SegmentMember } from '@rodasoft/domain';
import { ButtonComponent, ModalComponent, NoteComponent, RadioCardComponent, RadioCardGroupComponent, ToastService } from '@rodasoft/ui';
import { problemOf } from '../../../core/api-error';
import { saveBlob } from '../../../core/file-download';
import { CrmApi } from '../crm-api.service';
import { crmMessage } from '../crm-format';
import { WhatsappChatsDialog } from './whatsapp-chats.dialog';

type Way = 'xlsx' | 'csv' | 'whatsapp' | 'mail';

/**
 * "Exportar segmento" (HU-CRM-11): Excel (.xlsx), CSV, "Chats de WhatsApp uno por uno" or "Correo". The files carry the name, primary contact, phone,
 * WhatsApp, e-mail, term and discount of the active customers of the segment. Nothing is sent from the system (decision #64): the mail opens the
 * person's own client with the addresses in BCC, or copies them when there are too many for a link.
 */
@Component({
  selector: 'rs-segment-export-dialog',
  imports: [ButtonComponent, ModalComponent, NoteComponent, RadioCardComponent, RadioCardGroupComponent, WhatsappChatsDialog],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './segment-export.dialog.html',
  styleUrl: './segment-export.dialog.scss',
})
export class SegmentExportDialog {
  private readonly api = inject(CrmApi);
  private readonly toast = inject(ToastService);

  readonly open = model(false);
  readonly segmentId = input.required<string>();
  readonly code = input('');
  readonly name = input('');

  protected readonly way = signal<Way>('xlsx');
  protected readonly busy = signal(false);
  protected readonly submitError = signal<string | null>(null);
  protected readonly chatsOpen = signal(false);
  protected readonly members = signal<readonly SegmentMember[]>([]);

  constructor() {
    // every time the dialog opens it starts with Excel
    effect(() => {
      if (!this.open()) return;
      untracked(() => {
        this.way.set('xlsx');
        this.busy.set(false);
        this.submitError.set(null);
      });
    });
  }

  protected setWay(value: unknown) {
    if (value === 'xlsx' || value === 'csv' || value === 'whatsapp' || value === 'mail') this.way.set(value);
  }

  protected run() {
    if (this.busy()) return;
    this.busy.set(true);
    this.submitError.set(null);
    const way = this.way();
    if (way === 'xlsx' || way === 'csv') {
      this.api.exportSegment(this.segmentId(), way).subscribe({
        next: (blob) => {
          this.busy.set(false);
          saveBlob(blob, `segmento-${this.code().toLowerCase()}.${way}`);
          this.open.set(false);
        },
        error: (err: unknown) => this.fail(err),
      });
      return;
    }
    this.api.segmentMembers(this.segmentId()).subscribe({
      next: (members) => {
        this.busy.set(false);
        if (way === 'whatsapp') {
          this.members.set(members);
          this.open.set(false);
          this.chatsOpen.set(true);
        } else this.mail(members);
      },
      error: (err: unknown) => this.fail(err),
    });
  }

  /** One mail window with every address in BCC; when the link would be too long the addresses are copied for the person to paste. */
  private mail(members: readonly SegmentMember[]) {
    const emails = members.map((member) => member.email).filter((email): email is string => !!email);
    if (emails.length === 0) {
      this.submitError.set('Ningún cliente del segmento tiene correo.');
      return;
    }
    const mailto = bccMailto(emails);
    this.open.set(false);
    if (mailto.href) {
      window.location.href = mailto.href;
      return;
    }
    const list = [...new Set(emails)].join(', ');
    const unique = list.split(', ').length;
    const failed = () => this.toast.warning('No pudimos copiar los correos. Descarga el segmento en Excel o CSV.');
    if (!navigator.clipboard) {
      failed();
      return;
    }
    void navigator.clipboard.writeText(list).then(
      () => this.toast.info(`Son demasiados correos para un enlace: copiamos los ${unique} para que los pegues en la copia oculta.`),
      failed,
    );
  }

  private fail(err: unknown) {
    this.busy.set(false);
    this.submitError.set(crmMessage(problemOf(err)));
  }
}
