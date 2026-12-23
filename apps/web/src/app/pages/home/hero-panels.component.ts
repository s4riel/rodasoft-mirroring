import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { storePurpose } from '@rodasoft/domain';
import { GlassPanelComponent, IconComponent, TiltDirective } from '@rodasoft/ui';
import { formatPrice, stockLabel } from '../catalog/catalog-query';
import type { HomeFeatured } from './featured';

const millimetres = (value: number) => `${value.toLocaleString('es-BO', { maximumFractionDigits: 3 })} mm`;

/** Left glass panel of the hero: measures and stock of the featured bearing. Flat at rest, tilts toward the pointer on hover. */
@Component({
  selector: 'rs-spec-panel',
  imports: [GlassPanelComponent, RouterLink],
  hostDirectives: [TiltDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'side-left' },
  template: `
    <rs-glass-panel padding="md" [elevation]="2">
      @if (featured(); as f) {
        <div class="head">
          <h2 class="title">Ficha técnica</h2>
          <span class="sub">{{ f.card.code }}</span>
        </div>
        <ul class="dims">
          @for (d of dimensions(); track d.symbol) {
            <li>
              <span>{{ d.symbol }} · {{ d.label }}</span>
              <b>{{ d.value }}</b>
            </li>
          }
        </ul>
        <p class="stock" [attr.data-level]="f.card.stock.level === 'low' ? 'low' : 'ok'">
          <i class="dot" aria-hidden="true"></i>
          <span><b>{{ stock() }}</b></span>
        </p>
      } @else {
        <div class="head">
          <h2 class="title">¿Tienes la medida?</h2>
        </div>
        <p class="text">Búscala en el catálogo por diámetro interior, exterior y ancho.</p>
        <a class="product" routerLink="/productos">Buscar por medida</a>
      }
    </rs-glass-panel>
  `,
  styleUrl: './hero-panels.scss',
})
export class SpecPanelComponent {
  readonly featured = input.required<HomeFeatured | null>();

  protected readonly dimensions = computed(() => {
    const dims = this.featured()?.card.dimensions;
    return [
      { symbol: 'd', label: 'Diámetro interior', raw: dims?.d },
      { symbol: 'D', label: 'Diámetro exterior', raw: dims?.D },
      { symbol: 'B', label: 'Ancho', raw: dims?.B },
    ].flatMap(({ raw, ...row }) => (raw == null ? [] : [{ ...row, value: millimetres(raw) }]));
  });
  protected readonly stock = computed(() => {
    const stock = this.featured()?.card.stock;
    if (!stock) return '';
    return stock.level === 'in_stock' ? `${stock.quantity} u. en stock` : stockLabel(stock);
  });
}

/** Right glass panel of the hero: what the featured bearing is for, two of its specifications, its price and the way to it. */
@Component({
  selector: 'rs-info-panel',
  imports: [GlassPanelComponent, RouterLink, IconComponent],
  hostDirectives: [TiltDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'side-right' },
  template: `
    <rs-glass-panel padding="md" [elevation]="2">
      <div class="head">
        <h2 class="title">Información</h2>
      </div>
      @if (featured(); as f) {
        @if (purpose()) {
          <p class="text">{{ purpose() }}</p>
        }
        @if (specs().length) {
          <ul class="dims">
            @for (s of specs(); track s.key) {
              <li>
                <span>{{ s.label }}</span>
                <b>{{ s.value }}</b>
              </li>
            }
          </ul>
        }
        <a class="product" [routerLink]="['/p', f.card.slug]">
          <span>{{ f.card.brand.name }} {{ f.card.code }} · {{ price() }}</span>
          <span class="badge"><i class="dot" aria-hidden="true"></i>En stock</span>
        </a>
        <!-- the cart arrives in S4: the button says what it does -->
        <a class="buy" [routerLink]="['/p', f.card.slug]">
          Ver producto
          <rs-icon name="arrow" [size]="20" />
        </a>
      } @else {
        <p class="text">Precios y stock a la vista, con factura y retiro en sucursal.</p>
        <a class="buy" routerLink="/productos">
          Ver el catálogo
          <rs-icon name="arrow" [size]="20" />
        </a>
      }
    </rs-glass-panel>
  `,
  styleUrl: './hero-panels.scss',
})
export class InfoPanelComponent {
  readonly featured = input.required<HomeFeatured | null>();

  protected readonly price = computed(() => formatPrice(this.featured()?.card.price ?? '0'));
  protected readonly purpose = computed(() => {
    const page = this.featured()?.page;
    return page ? storePurpose(page.categoryPath) : null;
  });
  protected readonly specs = computed(() => (this.featured()?.page?.specs ?? []).filter((s) => s.key === 'limitingSpeed' || s.key === 'dynamicLoad'));
}
