import { TestBed } from '@angular/core/testing';
import { click, fill, http, storeProviders, text } from '../store.testing';
import { DeliveryPage } from './delivery.page';

const BASE = '/api/v1/store/admin';
const ZONE = { id: 'z1', name: 'Cercado', city: 'Cochabamba', cost: null, description: null, isActive: true, sortOrder: 0 };
const POINT = { branchId: 'b1', branchName: 'Casa matriz', address: null, city: 'Cochabamba', enabled: false, openingHours: null, instructions: null };

describe('DeliveryPage (HU-TIE-05)', () => {
  function open() {
    TestBed.configureTestingModule({ providers: storeProviders() });
    const fixture = TestBed.createComponent(DeliveryPage);
    fixture.detectChanges();
    http().expectOne(`${BASE}/shipping-zones`).flush([ZONE]);
    http().expectOne(`${BASE}/pickup-points`).flush([POINT]);
    fixture.detectChanges();
    return fixture;
  }
  afterEach(() => http().verify());

  it('lists the zones and the branches', () => {
    const content = text(open().nativeElement);

    expect(content).toContain('A coordinar');
    expect(content).toContain('Casa matriz');
  });

  it('creates a zone, reading a comma as the decimal separator', () => {
    const fixture = open();
    click('zone-new');
    fixture.detectChanges();
    fill('zone-name', 'Sacaba');
    fill('zone-city', 'Cochabamba');
    fill('zone-cost', '12,5');
    click('zone-save');

    const request = http().expectOne(`${BASE}/shipping-zones`);
    expect(request.request.body).toMatchObject({ name: 'Sacaba', city: 'Cochabamba', cost: '12.5', isActive: true });
    request.flush({ ...ZONE, id: 'z2' });
    http().expectOne(`${BASE}/shipping-zones`).flush([ZONE]);
    http().expectOne(`${BASE}/pickup-points`).flush([POINT]);
  });

  it('asks for the name before saving', () => {
    const fixture = open();
    click('zone-new');
    fixture.detectChanges();
    click('zone-save');
    fixture.detectChanges();

    expect(text(document.body)).toContain('Escribe el nombre de la zona.');
  });
});
