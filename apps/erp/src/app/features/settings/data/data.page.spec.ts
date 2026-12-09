import { TestBed } from '@angular/core/testing';
import type { BackupView, BackupsSummary } from '@rodasoft/domain';
import { http as httpOf, SETTINGS_ADMIN, settingsProviders, text } from '../settings.testing';
import { BACKUP_POLL_LIMIT_MS, BACKUP_POLL_MS, DataPage } from './data.page';

const HOUR_MS = 3_600_000;
const backup = (over: Partial<BackupView> = {}): BackupView => ({
  id: 'b1',
  status: 'SUCCEEDED',
  trigger: 'SCHEDULED',
  startedAt: new Date(Date.now() - 2.5 * HOUR_MS).toISOString(),
  finishedAt: new Date(Date.now() - 2.2 * HOUR_MS).toISOString(),
  sizeBytes: 5 * 1024 * 1024,
  error: null,
  requestedBy: null,
  ...over,
});
const summary = (over: Partial<BackupsSummary> = {}): BackupsSummary => {
  const items = over.items ?? [backup()];
  return { lastSucceeded: items.find((i) => i.status === 'SUCCEEDED') ?? null, health: 'OK', running: false, items, ...over };
};
const URL = '/api/v1/settings/backups';

describe('DataPage (HU-CFG-07)', () => {
  async function open(data: BackupsSummary, granted: readonly string[] = SETTINGS_ADMIN) {
    TestBed.configureTestingModule({ providers: settingsProviders(granted) });
    const fixture = TestBed.createComponent(DataPage);
    fixture.detectChanges();
    httpOf().expectOne(URL).flush(data);
    fixture.detectChanges();
    return fixture;
  }
  const el = (fixture: { nativeElement: unknown }) => fixture.nativeElement as HTMLElement;
  const byId = (fixture: { nativeElement: unknown }, id: string) => el(fixture).querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  afterEach(() => {
    httpOf().verify();
    jest.useRealTimers();
  });

  it('highlights the last successful backup with its date, how long ago, size and state, and lists every backup', async () => {
    const fixture = await open(summary({ items: [backup({ id: 'b2', trigger: 'MANUAL', requestedBy: 'Ana', status: 'FAILED', error: 'pg_dump exited with code 1', sizeBytes: null, finishedAt: null }), backup()], health: 'ATTENTION' }));
    const card = text(byId(fixture, 'backup-last'));
    expect(card).toContain('Último respaldo exitoso');
    expect(card).toContain('hace 2 h');
    expect(card).toContain('5,0 MB');
    expect(card).toContain('Exitoso');
    const table = text(el(fixture).querySelector('rs-doc-table'));
    expect(table).toContain('Automático');
    expect(table).toContain('Manual · Ana');
    expect(table).toContain('Falló');
    expect(table).toContain('5,0 MB');
  });

  it('shows no attention note when all is well, and the reason when the last backup is stale or failed', async () => {
    const ok = await open(summary());
    expect(byId(ok, 'backup-attention')).toBeNull();
    TestBed.resetTestingModule();
    const stale = await open(summary({ health: 'ATTENTION' }));
    expect(text(byId(stale, 'backup-attention'))).toContain('más de 26 horas');
  });

  it('says there is no successful backup yet, and shows the empty state when the list is empty', async () => {
    const fixture = await open(summary({ items: [], lastSucceeded: null, health: 'NONE' }));
    expect(text(byId(fixture, 'backup-last-empty'))).toContain('Todavía no hay ningún respaldo exitoso');
    expect(text(byId(fixture, 'backup-attention'))).toContain('Todavía no hay ningún respaldo exitoso');
    expect(text(el(fixture))).toContain('Aún no hay respaldos');
    expect(el(fixture).querySelector('rs-doc-table')).toBeNull();
  });

  it('offers "Respaldar ahora" and "Descargar" only with settings.backups.manage, and Descargar only on successful backups', async () => {
    const items = [backup({ id: 'b2', status: 'FAILED', error: 'x' }), backup({ id: 'b3', status: 'EXPIRED' }), backup({ id: 'b1' })];
    const admin = await open(summary({ items }));
    expect(byId(admin, 'backup-run')).not.toBeNull();
    expect(byId(admin, 'backup-download-b1')).not.toBeNull();
    expect(byId(admin, 'backup-download-b2')).toBeNull();
    expect(byId(admin, 'backup-download-b3')).toBeNull();
    TestBed.resetTestingModule();
    const viewer = await open(summary({ items }), ['settings.backups.view']);
    expect(byId(viewer, 'backup-run')).toBeNull();
    expect(byId(viewer, 'backup-download-b1')).toBeNull();
    expect(text(el(viewer).querySelector('rs-doc-table'))).toContain('Exitoso');
  });

  it('"Respaldar ahora" queues the backup, shows it running and polls every 3 s until it ends', async () => {
    jest.useFakeTimers();
    const fixture = await open(summary());
    (byId(fixture, 'backup-run') as HTMLButtonElement).click();
    httpOf().expectOne({ method: 'POST', url: `${URL}/run` }).flush(backup({ id: 'b9', status: 'RUNNING', trigger: 'MANUAL', finishedAt: null, sizeBytes: null }), { status: 202, statusText: 'Accepted' });
    httpOf().expectOne(URL).flush(summary({ running: true, items: [backup({ id: 'b9', status: 'RUNNING', finishedAt: null, sizeBytes: null }), backup()] }));
    fixture.detectChanges();
    expect(text(byId(fixture, 'backup-running'))).toContain('Respaldo en curso');
    expect((byId(fixture, 'backup-run') as HTMLButtonElement).disabled).toBe(true);

    jest.advanceTimersByTime(BACKUP_POLL_MS);
    httpOf().expectOne(URL).flush(summary({ running: true, items: [backup({ id: 'b9', status: 'RUNNING', finishedAt: null }), backup()] }));
    jest.advanceTimersByTime(BACKUP_POLL_MS);
    httpOf().expectOne(URL).flush(summary({ items: [backup({ id: 'b9', trigger: 'MANUAL' }), backup()] }));
    fixture.detectChanges();
    expect(byId(fixture, 'backup-running')).toBeNull();
    jest.advanceTimersByTime(BACKUP_POLL_MS * 3); // no more polling once it ended
  });

  it('gives up polling after 15 minutes', async () => {
    jest.useFakeTimers();
    const fixture = await open(summary({ running: true, items: [backup({ status: 'RUNNING', finishedAt: null }), backup({ id: 'b0' })] }));
    expect(fixture).toBeTruthy();
    const running = summary({ running: true, items: [backup({ status: 'RUNNING', finishedAt: null }), backup({ id: 'b0' })] });
    for (let elapsed = 0; elapsed < BACKUP_POLL_LIMIT_MS; elapsed += BACKUP_POLL_MS) {
      jest.advanceTimersByTime(BACKUP_POLL_MS);
      httpOf().expectOne(URL).flush(running);
    }
    jest.advanceTimersByTime(BACKUP_POLL_MS * 2);
    httpOf().expectNone(URL);
  });

  it('shows the message when a backup is already running (BACKUP_RUNNING) and reloads the list', async () => {
    const fixture = await open(summary());
    (byId(fixture, 'backup-run') as HTMLButtonElement).click();
    httpOf().expectOne({ method: 'POST', url: `${URL}/run` }).flush({ code: 'BACKUP_RUNNING', message: 'x' }, { status: 409, statusText: 'Conflict' });
    httpOf().expectOne(URL).flush(summary());
    fixture.detectChanges();
    expect(text(byId(fixture, 'backup-run-error'))).toContain('Ya hay un respaldo en curso');
  });

  it('opens the download warning for the chosen backup', async () => {
    const fixture = await open(summary());
    (byId(fixture, 'backup-download-b1') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(text(byId(fixture, 'backup-download-warning'))).toContain('toda la base de datos de las dos empresas');
  });

  it('shows the no-permission state on a 403 and an error with retry on other failures', async () => {
    TestBed.configureTestingModule({ providers: settingsProviders(['settings.backups.view']) });
    const forbidden = TestBed.createComponent(DataPage);
    forbidden.detectChanges();
    httpOf().expectOne(URL).flush({ code: 'NO_PERMISSION', message: 'x' }, { status: 403, statusText: 'Forbidden' });
    forbidden.detectChanges();
    expect(text(el(forbidden))).toContain('No tienes permiso para ver los respaldos');
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: settingsProviders() });
    const failed = TestBed.createComponent(DataPage);
    failed.detectChanges();
    httpOf().expectOne(URL).flush({ code: 'X', message: 'boom' }, { status: 500, statusText: 'Server Error' });
    failed.detectChanges();
    expect(text(el(failed))).toContain('No pudimos cargar los respaldos');
    expect(text(el(failed))).toContain('Reintentar');
  });

  it('shows a skeleton while loading', () => {
    TestBed.configureTestingModule({ providers: settingsProviders() });
    const fixture = TestBed.createComponent(DataPage);
    fixture.detectChanges();
    expect(el(fixture).querySelector('[aria-busy="true"]')).not.toBeNull();
    httpOf().expectOne(URL).flush(summary());
  });
});
