import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { GlassPanelComponent, IconComponent, TiltDirective } from '@rodasoft/ui';
import { HOME_INFO_PANEL, HOME_SPEC_PANEL } from './home.sample-data';

/** Left glass panel of the hero: technical sheet and stock of the featured bearing. Flat at rest, tilts toward the pointer on hover. Sample data until S1. */
@Component({
  selector: 'rs-spec-panel',
  imports: [GlassPanelComponent],
  hostDirectives: [TiltDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'side-left' },
  template: `
    <rs-glass-panel padding="md" [elevation]="2">
      <div class="head">
        <h2 class="title">{{ data.title }}</h2>
        <span class="sub">{{ data.product }}</span>
      </div>
      <ul class="dims">
        @for (d of data.dimensions; track d.symbol) {
          <li>
            <span>{{ d.symbol }} · {{ d.label }}</span>
            <b>{{ d.value }}</b>
          </li>
        }
      </ul>
      <p class="stock" [attr.data-level]="data.stock.level">
        <i class="dot" aria-hidden="true"></i>
        <span>
          <b>{{ data.stock.text }}</b> · {{ data.stock.places }}
        </span>
      </p>
    </rs-glass-panel>
  `,
  styleUrl: './hero-panels.scss',
})
export class SpecPanelComponent {
  protected readonly data = HOME_SPEC_PANEL;
}

/** Right glass panel of the hero: product information, two spec rows and the add-to-cart action. Sample data until S1. */
@Component({
  selector: 'rs-info-panel',
  imports: [GlassPanelComponent, RouterLink, IconComponent],
  hostDirectives: [TiltDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'side-right' },
  template: `
    <rs-glass-panel padding="md" [elevation]="2">
      <div class="head">
        <h2 class="title">{{ data.title }}</h2>
      </div>
      <p class="text">{{ data.text }}</p>
      <ul class="dims">
        @for (s of data.specs; track s.label) {
          <li>
            <span>{{ s.label }}</span>
            <b>{{ s.value }}</b>
          </li>
        }
      </ul>
      <a class="product" [routerLink]="data.product.link">
        <span>{{ data.product.brand }} {{ data.product.name }} · {{ data.product.price }}</span>
        <span class="badge"><i class="dot" aria-hidden="true"></i>{{ data.product.stock }}</span>
      </a>
      <!-- the cart arrives in S4: until then it leads to the product -->
      <a class="buy" [routerLink]="data.product.link">
        <rs-icon name="cart" [size]="20" />
        {{ data.cartLabel }}
      </a>
    </rs-glass-panel>
  `,
  styleUrl: './hero-panels.scss',
})
export class InfoPanelComponent {
  protected readonly data = HOME_INFO_PANEL;
}
