import { provideZonelessChangeDetection } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { Observable, of } from 'rxjs';
import { StoreApiClient } from '../data-access/store-api.client';
import { SiteSearchComponent, SUGGEST_DEBOUNCE_MS } from './site-search.component';

const CARD = {
  category: { slug: 'rigidos-de-bolas', name: 'Rígidos de bolas' },
  id: 'p1',
  slug: 'rodamiento-6205',
  code: '6205-2RS',
  name: 'Rodamiento 6205-2RS',
  brand: { slug: 'skf', name: 'SKF' },
  price: '85.00',
  photo: 'a_v1.jpg',
  stock: { quantity: 9, level: 'in_stock' },
};
const ANSWER = { query: '6205', products: [CARD], equivalents: [], categories: [], brands: [{ slug: 'skf', name: 'SKF', productCount: 2 }] };

describe('SiteSearchComponent', () => {
  const api = { suggest: jest.fn(), photoUrl: (file: string) => `/photo/${file}` };
  let fixture: ComponentFixture<SiteSearchComponent>;
  let el: HTMLElement;
  let input: HTMLInputElement;
  let navigate: jest.SpyInstance;

  const settle = async (ms = 0) => {
    await jest.advanceTimersByTimeAsync(ms);
    fixture.detectChanges();
  };
  async function type(value: string) {
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
  }
  const key = async (name: string) => {
    input.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));
    await settle();
  };

  beforeEach(async () => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    api.suggest.mockReturnValue(of(ANSWER));
    TestBed.configureTestingModule({
      imports: [SiteSearchComponent],
      providers: [provideZonelessChangeDetection(), provideRouter([]), { provide: StoreApiClient, useValue: api }],
    });
    navigate = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    fixture = TestBed.createComponent(SiteSearchComponent);
    el = fixture.nativeElement;
    await settle();
    input = el.querySelector('input') as HTMLInputElement;
  });
  afterEach(() => jest.useRealTimers());

  it('asks once after the buyer pauses, with what was typed last', async () => {
    await type('62');
    await settle(SUGGEST_DEBOUNCE_MS - 50);
    await type('6205');
    await settle(SUGGEST_DEBOUNCE_MS);
    expect(api.suggest.mock.calls).toEqual([['6205']]);
  });

  it('does not ask about a single character', async () => {
    await type('6');
    await settle(SUGGEST_DEBOUNCE_MS);
    expect(api.suggest).not.toHaveBeenCalled();
  });

  it('cancels the request in flight as soon as the text changes', async () => {
    let cancelled = false;
    api.suggest.mockReturnValueOnce(new Observable(() => () => void (cancelled = true)));
    await type('6205');
    await settle(SUGGEST_DEBOUNCE_MS);
    await type('6206');
    expect(cancelled).toBe(true);
  });

  it('shows photo, code, brand, price and stock', async () => {
    await type('6205');
    await settle(SUGGEST_DEBOUNCE_MS);
    const option = el.querySelector('[role="option"]') as HTMLElement;
    for (const part of ['6205-2RS', 'SKF', 'Bs\u00a085,00', 'En stock']) expect(option.textContent).toContain(part);
    expect(option.querySelector('img')?.getAttribute('src')).toBe('/photo/a_v1.jpg');
  });

  it('opens what the buyer picks', async () => {
    await type('6205');
    await settle(SUGGEST_DEBOUNCE_MS);
    await key('ArrowDown');
    await key('Enter');
    expect(navigate).toHaveBeenLastCalledWith(['/p', 'rodamiento-6205']);
    await key('ArrowDown');
    await key('ArrowDown');
    await key('ArrowDown');
    await key('Enter');
    expect(navigate).toHaveBeenLastCalledWith(['/productos'], { queryParams: { marca: 'skf' } });
  });

  it('goes to the results page on submit', async () => {
    await type(' 25x52x15 ');
    (el.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit'));
    expect(navigate).toHaveBeenCalledWith(['/buscar'], { queryParams: { q: '25x52x15' } });
  });
});
