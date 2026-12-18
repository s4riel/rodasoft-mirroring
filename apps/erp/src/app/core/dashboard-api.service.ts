import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type { DashboardHome, DashboardTasks } from '@rodasoft/domain';
import { ALL_BRANCHES } from '@rodasoft/ui';
import type { Observable } from 'rxjs';

/** HU-BC-05, HU-BC-08 · the Home and the alerts. The active branch of the selector narrows both; "all" asks for every branch the user operates. */
@Injectable({ providedIn: 'root' })
export class DashboardApi {
  private readonly http = inject(HttpClient);

  home(branchId: string): Observable<DashboardHome> {
    return this.http.get<DashboardHome>('/api/v1/dashboard/home', { params: this.params(branchId) });
  }

  tasks(branchId: string): Observable<DashboardTasks> {
    return this.http.get<DashboardTasks>('/api/v1/dashboard/tasks', { params: this.params(branchId) });
  }

  private params(branchId: string): HttpParams {
    return branchId === ALL_BRANCHES ? new HttpParams() : new HttpParams().set('branchId', branchId);
  }
}
