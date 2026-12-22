import { NgTemplateOutlet } from '@angular/common';
import { booleanAttribute, ChangeDetectionStrategy, Component, input } from '@angular/core';
import { IconComponent } from '../icon/icon.component';
import { IconName } from '../icon/icons';

/**
 * A "why us" item of the store Home: an icon in a glass tile, a short title and a one-line benefit, left-aligned. Give it an
 * `href` to make the whole item a link (`external` opens it in a new tab and adds a screen-reader note); without one it is
 * plain text. Meant to sit in equal grid cells.
 */
@Component({
  selector: 'rs-feature-item',
  imports: [IconComponent, NgTemplateOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './feature-item.component.html',
  styleUrl: './feature-item.component.scss',
})
export class FeatureItemComponent {
  readonly icon = input.required<IconName>();
  readonly title = input.required<string>();
  readonly description = input('');
  readonly href = input<string | null>(null);
  /** The link leaves the site: opens in a new tab and says so to screen readers. */
  readonly external = input(false, { transform: booleanAttribute });
}
