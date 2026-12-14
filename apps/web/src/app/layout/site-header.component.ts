import { ChangeDetectionStrategy, Component, input, signal } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { DrawerComponent, IconComponent } from '@rodasoft/ui';

/**
 * Site/Header: links on the left, centered logo, search, cart and account on the right (from `lg`). Below `lg` a hamburger opens the links in a drawer;
 * below `md` a bottom bar (Inicio, Productos, Buscar, Carrito, Contacto) is fixed to the screen, with the safe area respected.
 */
@Component({
  selector: 'rs-site-header',
  imports: [RouterLink, RouterLinkActive, IconComponent, DrawerComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './site-header.component.html',
  styleUrl: './site-header.component.scss',
})
export class SiteHeaderComponent {
  readonly brand = input('Rodalaser');
  protected readonly menuOpen = signal(false);
  protected readonly links = [
    { path: '/productos', label: 'Productos' },
    { path: '/marcas', label: 'Marcas' },
    { path: '/sectores', label: 'Sectores' },
    { path: '/nosotros', label: 'Nosotros' },
    { path: '/novedades', label: 'Novedades' },
    { path: '/contacto', label: 'Contacto' },
  ];
}
