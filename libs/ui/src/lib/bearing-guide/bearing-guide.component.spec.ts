import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { BearingGuideComponent } from './bearing-guide.component';

describe('BearingGuideComponent', () => {
  async function render(compact = false) {
    TestBed.configureTestingModule({ imports: [BearingGuideComponent], providers: [provideRouter([])] });
    const navigate = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const fixture = TestBed.createComponent(BearingGuideComponent);
    fixture.componentRef.setInput('whatsappHref', 'https://wa.me/1?text=hola');
    fixture.componentRef.setInput('compact', compact);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const submit = async (form: HTMLFormElement) => {
      form.dispatchEvent(new Event('submit', { cancelable: true }));
      await fixture.whenStable();
    };
    return { el, fixture, navigate, submit };
  }

  it('has the three paths and works as plain forms before JavaScript', async () => {
    const { el } = await render();
    expect(el.querySelectorAll('input[type=radio]')).toHaveLength(3);
    expect(el.querySelector('form[action="/buscar"] input[name="q"]')).not.toBeNull();
    expect(Array.from(el.querySelectorAll('form[action="/productos"] input')).map((i) => i.getAttribute('name'))).toEqual(['d', 'D', 'B']);
    expect(el.querySelector('a[href^="https://wa.me/"]')).not.toBeNull();
    expect(el.textContent).toContain('adjunta tú la foto');
  });

  it('searches the typed code', async () => {
    const { el, navigate, submit } = await render();
    (el.querySelector('input[name="q"]') as HTMLInputElement).value = ' 6205 ';
    await submit(el.querySelector('form[action="/buscar"]') as HTMLFormElement);
    expect(navigate).toHaveBeenCalledWith(['/buscar'], { queryParams: { q: '6205' } });
  });

  it('searches the measures with comma decimals, and asks for one when there is none', async () => {
    const { el, navigate, submit } = await render();
    const form = el.querySelector('form[action="/productos"]') as HTMLFormElement;
    await submit(form);
    expect(navigate).not.toHaveBeenCalled();
    expect(el.textContent).toContain('Escribe al menos una medida');
    const inputs = form.querySelectorAll('input');
    ['25,1', '52'].forEach((value, i) => {
      inputs[i].value = value;
      inputs[i].dispatchEvent(new Event('input'));
    });
    await submit(form);
    expect(navigate).toHaveBeenCalledWith(['/productos'], { queryParams: { d: 25, D: 52 } });
  });

  it('shows only a button when compact and opens a dialog', async () => {
    const { el } = await render(true);
    const dialog = el.querySelector('dialog') as HTMLDialogElement;
    dialog.showModal = jest.fn();
    (el.querySelector('button.trigger') as HTMLButtonElement).click();
    expect(dialog.showModal).toHaveBeenCalled();
  });
});
