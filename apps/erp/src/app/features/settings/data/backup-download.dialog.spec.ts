import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { BackupView } from '@rodasoft/domain';
import { http as httpOf, settingsProviders, text } from '../settings.testing';
import { BackupDownloadDialog } from './backup-download.dialog';

const BACKUP: BackupView = { id: 'b1', status: 'SUCCEEDED', trigger: 'SCHEDULED', startedAt: '2026-12-09T07:05:00.000Z', finishedAt: '2026-12-09T07:06:00.000Z', sizeBytes: 2048, error: null, requestedBy: null };

@Component({ imports: [BackupDownloadDialog], template: `<rs-backup-download-dialog [(open)]="open" [backup]="backup" />` })
class Host {
  open = signal(true);
  backup = BACKUP;
}

describe('BackupDownloadDialog (HU-CFG-07)', () => {
  function create() {
    TestBed.configureTestingModule({ providers: settingsProviders() });
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    fixture.detectChanges();
    return fixture;
  }
  const el = (fixture: { nativeElement: unknown }) => fixture.nativeElement as HTMLElement;
  const byId = (fixture: { nativeElement: unknown }, id: string) => el(fixture).querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
  afterEach(() => {
    httpOf().verify();
    jest.restoreAllMocks();
  });

  it('warns that the file holds the data of both companies, is confidential and that the download is registered', () => {
    const fixture = create();
    expect(text(byId(fixture, 'backup-download-warning'))).toContain('toda la base de datos de las dos empresas');
    expect(text(el(fixture))).toContain('confidencial');
    expect(text(el(fixture))).toContain('queda registrada en la auditoría');
    expect(text(el(fixture))).toContain('2,0 KB');
  });

  it('opens a signed bucket link in a new tab', () => {
    const fixture = create();
    const open = jest.spyOn(window, 'open').mockReturnValue(null);
    (byId(fixture, 'backup-download-confirm') as HTMLButtonElement).click();
    httpOf().expectOne('/api/v1/settings/backups/b1/download').flush({ url: 'https://bucket.example.com/backups/x.dump?sig=1', expiresAt: '2026-12-09T07:10:00.000Z' });
    fixture.detectChanges();
    expect(open).toHaveBeenCalledWith('https://bucket.example.com/backups/x.dump?sig=1', '_blank', 'noopener');
    expect(byId(fixture, 'backup-download-started')).not.toBeNull();
  });

  it('with the local driver fetches the file with the session and saves it', () => {
    const fixture = create();
    const create_ = jest.fn(() => 'blob:x');
    Object.assign(URL, { createObjectURL: create_, revokeObjectURL: jest.fn() });
    const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    (byId(fixture, 'backup-download-confirm') as HTMLButtonElement).click();
    httpOf().expectOne('/api/v1/settings/backups/b1/download').flush({ url: 'settings/backups/b1/file', expiresAt: '2026-12-09T07:10:00.000Z' });
    httpOf().expectOne('/api/v1/settings/backups/b1/file').flush(new Blob(['PGDMP']));
    fixture.detectChanges();
    expect(click).toHaveBeenCalled();
    expect(create_).toHaveBeenCalled();
    expect(byId(fixture, 'backup-download-started')).not.toBeNull();
  });

  it('shows the API message when the backup is no longer available', () => {
    const fixture = create();
    (byId(fixture, 'backup-download-confirm') as HTMLButtonElement).click();
    httpOf().expectOne('/api/v1/settings/backups/b1/download').flush({ code: 'BACKUP_NOT_AVAILABLE', message: 'x' }, { status: 404, statusText: 'Not Found' });
    fixture.detectChanges();
    expect(text(byId(fixture, 'backup-download-error'))).toContain('ya no está disponible');
  });
});
