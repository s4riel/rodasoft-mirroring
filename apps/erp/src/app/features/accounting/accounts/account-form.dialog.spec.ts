import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { AccountItem } from '@rodasoft/domain';
import { account, accountingProviders, http as httpOf, text } from '../accounting.testing';
import { AccountFormDialog } from './account-form.dialog';

@Component({
  imports: [AccountFormDialog],
  template: `<rs-account-form-dialog [(open)]="open" [account]="edited()" [parent]="parent()" [codeMask]="[1, 1, 1, 2, 3]" maskHint="9.9.9.99.999" (saved)="saved.push($event)" />`,
})
class Host {
  readonly open = signal(false);
  readonly edited = signal<AccountItem | null>(null);
  readonly parent = signal<AccountItem | null>(null);
  readonly saved: AccountItem[] = [];
}

describe('AccountFormDialog', () => {
  async function open(setup: (host: Host) => void = () => undefined) {
    TestBed.configureTestingModule({ providers: accountingProviders() });
    const fixture = TestBed.createComponent(Host);
    setup(fixture.componentInstance);
    fixture.componentInstance.open.set(true);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  }
  const field = (id: string) => document.querySelector(`#${id}`) as HTMLInputElement;
  const type = (id: string, value: string) => {
    const input = field(id);
    input.value = value;
    input.dispatchEvent(new Event('input'));
  };
  const save = () => (document.querySelector('[data-testid="account-save"]') as HTMLButtonElement).click();
  afterEach(() => httpOf().verify());

  it('starts a sub-account with the code of its parent and its type', async () => {
    const fixture = await open((host) => host.parent.set(account({ id: 'a111', code: '1.1.1', name: 'Disponible', level: 3 })));
    expect(text(document.body)).toContain('Nueva subcuenta');
    expect(field('account-parent').value).toBe('1.1.1 · Disponible');
    expect(field('account-code').value).toBe('1.1.1.');
    fixture.detectChanges();
  });

  it('refuses a code that breaks the mask or the parent prefix, and a missing name, before calling the API', async () => {
    const fixture = await open((host) => host.parent.set(account({ id: 'a111', code: '1.1.1', level: 3 })));
    type('account-code', '1.1.2.01');
    save();
    fixture.detectChanges();
    expect(text(document.body)).toContain('El código debe seguir el formato 9.9.9.99.999');
    expect(text(document.body)).toContain('Escribe el nombre de la cuenta.');
  });

  it('creates the account with its parent and shows the server refusal in Spanish', async () => {
    const fixture = await open((host) => host.parent.set(account({ id: 'a111', code: '1.1.1', level: 3 })));
    type('account-code', '1.1.1.05');
    type('account-name', 'Caja dólares');
    save();
    const request = httpOf().expectOne('/api/v1/accounting/accounts');
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toMatchObject({ code: '1.1.1.05', name: 'Caja dólares', parentId: 'a111', type: 'ASSET', nature: 'DEBIT' });
    request.flush({ code: 'ACCOUNT_CODE_TAKEN', message: 'taken' }, { status: 409, statusText: 'Conflict' });
    fixture.detectChanges();
    expect(text(document.body)).toContain('Ya existe otra cuenta con este código.');

    save();
    httpOf().expectOne('/api/v1/accounting/accounts').flush(account({ id: 'new', code: '1.1.1.05', name: 'Caja dólares', parentId: 'a111' }));
    fixture.detectChanges();
    expect(fixture.componentInstance.saved).toHaveLength(1);
    expect(fixture.componentInstance.open()).toBe(false);
  });

  it('offers the income statement section only to income and expense accounts and sends the one chosen (HU-CON-20)', async () => {
    const fixture = await open((host) => host.edited.set(account({ id: 'x1', code: '5.2.1.01', name: 'Sueldos', level: 4, parentId: 'x', type: 'EXPENSE', nature: 'DEBIT', isPostable: true, statementSection: 'OPERATING_EXPENSE', updatedAt: '2026-12-01T10:00:00.000Z' })));
    expect(document.querySelector('#account-section')).not.toBeNull();
    save();
    const request = httpOf().expectOne('/api/v1/accounting/accounts/x1');
    expect(request.request.body).toMatchObject({ statementSection: 'OPERATING_EXPENSE' });
    request.flush(account({ id: 'x1' }));
    fixture.detectChanges();
  });

  it('hides the income statement section for an asset account', async () => {
    await open((host) => host.parent.set(account({ id: 'a111', code: '1.1.1', level: 3 })));
    expect(document.querySelector('#account-section')).toBeNull();
  });

  it('edits with the version it loaded, so a concurrent change is refused', async () => {
    const edited = account({ id: 'a11101', code: '1.1.1.01', name: 'Caja', level: 4, parentId: 'a111', isPostable: true, updatedAt: '2026-12-01T10:00:00.000Z' });
    const fixture = await open((host) => host.edited.set(edited));
    expect(text(document.body)).toContain('Editar cuenta');
    type('account-name', 'Caja general');
    save();
    const request = httpOf().expectOne('/api/v1/accounting/accounts/a11101');
    expect(request.request.method).toBe('PATCH');
    expect(request.request.body).toMatchObject({ name: 'Caja general', expectedUpdatedAt: '2026-12-01T10:00:00.000Z' });
    expect(request.request.body.type).toBeUndefined();
    request.flush({ code: 'STALE_UPDATE', message: 'stale' }, { status: 409, statusText: 'Conflict' });
    fixture.detectChanges();
    expect(text(document.body)).toContain('Otro usuario modificó este registro.');
  });

  it('locks the code of an account that already has entries', async () => {
    await open((host) => host.edited.set(account({ id: 'x', code: '1.1.1.01', level: 4, parentId: 'a111', hasMovements: true })));
    expect(field('account-code').disabled).toBe(true);
  });
});
