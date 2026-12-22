import { ChangeDetectionStrategy, Component, inject, input, model, signal } from '@angular/core';
import { ButtonComponent, FileDropzoneComponent, IconComponent, NoteComponent } from '@rodasoft/ui';
import { problemOf } from '../../core/api-error';
import { contentMessage } from './content-format';
import { contentImageUrl, WebContentApi } from './web-content-api.service';

/** The optional image of a banner or a post: uploads it at once and keeps the file name in `file`. */
@Component({
  selector: 'rs-content-image-field',
  imports: [ButtonComponent, FileDropzoneComponent, IconComponent, NoteComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './image-field.component.html',
  styleUrl: './content.scss',
})
export class ContentImageFieldComponent {
  private readonly api = inject(WebContentApi);

  readonly label = input('Imagen');
  readonly file = model<string | null>(null);
  protected readonly uploading = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly url = contentImageUrl;

  protected pick(files: File[]): void {
    const [file] = files;
    if (!file) return;
    this.uploading.set(true);
    this.error.set(null);
    this.api.upload(file).subscribe({
      next: (result) => {
        this.uploading.set(false);
        this.file.set(result.file);
      },
      error: (error: unknown) => {
        this.uploading.set(false);
        this.error.set(contentMessage(problemOf(error)));
      },
    });
  }
}
