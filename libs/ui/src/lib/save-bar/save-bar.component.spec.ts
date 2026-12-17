import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { SaveBarComponent } from './save-bar.component';

@Component({
  imports: [SaveBarComponent],
  template: `<rs-save-bar message="Tienes cambios sin guardar"><button type="button">Descartar</button><button type="button">Guardar</button></rs-save-bar>`,
})
class HostComponent {}

describe('SaveBarComponent', () => {
  it('announces the message as a status and projects the actions in order', async () => {
    const fixture = TestBed.createComponent(HostComponent);
    await fixture.whenStable();
    const bar = fixture.nativeElement.querySelector('rs-save-bar') as HTMLElement;
    expect(bar.getAttribute('role')).toBe('status');
    expect(bar.querySelector('.message')?.textContent).toContain('Tienes cambios sin guardar');
    expect(Array.from(bar.querySelectorAll('.actions button')).map((b) => b.textContent)).toEqual(['Descartar', 'Guardar']);
  });
});
