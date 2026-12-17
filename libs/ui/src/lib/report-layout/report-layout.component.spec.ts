import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ReportLayoutComponent, ReportLayoutState } from './report-layout.component';

@Component({
  imports: [ReportLayoutComponent],
  template: `
    <rs-report-layout [state]="state" [generatedAt]="generatedAt" emptyTitle="No hay ventas" errorMessage="Falló" (retry)="retries = retries + 1">
      <button slot="actions" type="button">acción</button>
      <input slot="filters" aria-label="filtro" />
      <div slot="kpis" data-testid="kpis">kpis</div>
      <div slot="chart" data-testid="chart">gráfico</div>
      <div slot="table" data-testid="table">tabla</div>
    </rs-report-layout>
  `,
})
class HostComponent {
  state: ReportLayoutState = 'ready';
  generatedAt: string | null = '2026-12-17T14:30:00Z';
  retries = 0;
}

describe('ReportLayoutComponent', () => {
  async function render(state: ReportLayoutState, generatedAt: string | null = '2026-12-17T14:30:00Z') {
    const fixture = TestBed.createComponent(HostComponent);
    fixture.componentInstance.state = state;
    fixture.componentInstance.generatedAt = generatedAt;
    await fixture.whenStable();
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }

  it('shows kpis, chart and table, and the footer in La Paz time', async () => {
    const { el } = await render('ready');
    for (const id of ['kpis', 'chart', 'table']) expect(el.querySelector(`[data-testid="${id}"]`)).not.toBeNull();
    // 14:30 UTC is 10:30 in La Paz
    expect(el.querySelector('.footer')?.textContent?.trim()).toBe('Datos al 17/12/2026 10:30 · Montos en Bs');
  });

  it('hides the footer without a timestamp', async () => {
    const { el } = await render('ready', null);
    expect(el.querySelector('.footer')).toBeNull();
  });

  it('shows skeletons and marks itself busy while loading, keeping filters and actions', async () => {
    const { el } = await render('loading');
    expect(el.querySelectorAll('rs-skeleton').length).toBeGreaterThan(0);
    expect(el.querySelector('[data-testid="table"]')).toBeNull();
    expect(el.querySelector('rs-report-layout')?.getAttribute('aria-busy')).toBe('true');
    expect(el.querySelector('input')).not.toBeNull();
    expect(el.querySelector('button')?.textContent).toContain('acción');
  });

  it('shows the empty state with the title it is given and keeps the filters', async () => {
    const { el } = await render('empty');
    expect(el.querySelector('rs-empty-state')?.textContent).toContain('No hay ventas');
    expect(el.querySelector('[data-testid="chart"]')).toBeNull();
    expect(el.querySelector('input')).not.toBeNull();
  });

  it('hides "Reintentar" when it cannot help', async () => {
    const fixture = TestBed.createComponent(ReportLayoutComponent);
    fixture.componentRef.setInput('state', 'error');
    fixture.componentRef.setInput('retryable', false);
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('button')).toBeNull();
  });

  it('shows the error with "Reintentar" and emits retry', async () => {
    const { fixture, el } = await render('error');
    expect(el.querySelector('rs-note')?.textContent).toContain('Falló');
    const retry = Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes('Reintentar')) as HTMLElement;
    retry.click();
    expect(fixture.componentInstance.retries).toBe(1);
  });
});
