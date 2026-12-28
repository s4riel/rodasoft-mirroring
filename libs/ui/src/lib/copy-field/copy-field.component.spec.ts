import { TestBed } from '@angular/core/testing';
import { CopyFieldComponent } from './copy-field.component';

describe('CopyFieldComponent', () => {
  const writeText = jest.fn();

  async function render(copyValue = '') {
    const fixture = TestBed.createComponent(CopyFieldComponent);
    fixture.componentRef.setInput('label', 'Monto');
    fixture.componentRef.setInput('value', 'Bs 170,00');
    fixture.componentRef.setInput('copyValue', copyValue);
    fixture.componentRef.setInput('copyLabel', 'Copiar');
    fixture.componentRef.setInput('copiedLabel', 'Copiado');
    await fixture.whenStable();
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }

  beforeEach(() => {
    writeText.mockReset().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  });

  it('copies the value and says so', async () => {
    const { fixture, el } = await render();
    const button = el.querySelector('button') as HTMLButtonElement;
    expect(button.getAttribute('aria-label')).toBe('Copiar Monto');
    button.click();
    await fixture.whenStable();
    expect(writeText).toHaveBeenCalledWith('Bs 170,00');
    expect(el.querySelector('[aria-live]')?.textContent).toContain('Copiado: Monto');
  });

  it('copies the plain value when one is given', async () => {
    const { el } = await render('170,00');
    el.querySelector('button')?.click();
    expect(writeText).toHaveBeenCalledWith('170,00');
  });

  it('selects the value when the page may not copy', async () => {
    writeText.mockRejectedValue(new Error('denied'));
    const selectAllChildren = jest.fn();
    jest.spyOn(window, 'getSelection').mockReturnValue({ selectAllChildren } as unknown as Selection);
    const { fixture, el } = await render();
    el.querySelector('button')?.click();
    await fixture.whenStable();
    expect(selectAllChildren).toHaveBeenCalledWith(el.querySelector('.value'));
    expect(el.textContent).not.toContain('Copiado');
  });
});
