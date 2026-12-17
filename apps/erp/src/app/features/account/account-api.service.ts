import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type { AccountProfile, AccountSession, ChangePasswordInput, UpdateOwnAccountInput } from '@rodasoft/domain';
import { Observable } from 'rxjs';

const BASE = '/api/v1/account';

/** HU-BC-11, 12 · "Mi cuenta": the signed-in person's own profile and sessions. */
@Injectable({ providedIn: 'root' })
export class AccountApi {
  private readonly http = inject(HttpClient);

  profile(): Observable<AccountProfile> {
    return this.http.get<AccountProfile>(BASE);
  }
  updateName(body: UpdateOwnAccountInput): Observable<AccountProfile> {
    return this.http.patch<AccountProfile>(BASE, body);
  }
  changePassword(body: ChangePasswordInput): Observable<void> {
    return this.http.post<void>(`${BASE}/password`, body);
  }
  sessions(): Observable<AccountSession[]> {
    return this.http.get<AccountSession[]>(`${BASE}/sessions`);
  }
  revokeSession(id: string): Observable<void> {
    return this.http.delete<void>(`${BASE}/sessions/${id}`);
  }
  revokeOtherSessions(): Observable<void> {
    return this.http.delete<void>(`${BASE}/sessions`);
  }
}
