import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { AuthService } from '../../core/auth/auth.service';
import { fakeAuth, settle } from './auth-testing';
import { GoogleCallbackPage } from './google-callback.page';

describe('GoogleCallbackPage', () => {
  async function open(auth = fakeAuth()) {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), { provide: AuthService, useValue: auth }] });
    const router = TestBed.inject(Router);
    const byUrl = jest.spyOn(router, 'navigateByUrl').mockResolvedValue(true);
    const navigate = jest.spyOn(router, 'navigate').mockResolvedValue(true);
    const fixture = TestBed.createComponent(GoogleCallbackPage);
    fixture.componentRef.setInput('code', 'abc');
    fixture.detectChanges();
    await settle(fixture);
    return { fixture, auth, byUrl, navigate };
  }

  it('exchanges the one-time code and enters the ERP', async () => {
    const { fixture, auth, byUrl } = await open();
    expect(auth.exchangeGoogleCode).toHaveBeenCalledWith('abc');
    expect(byUrl).toHaveBeenCalledWith('/', { replaceUrl: true });
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Ingresando');
  });

  it('goes back to the login with the error code when the exchange fails', async () => {
    const auth = fakeAuth({ exchangeGoogleCode: jest.fn().mockRejectedValue(new HttpErrorResponse({ status: 401, error: { code: 'INVALID_CODE', message: 'x' } })) });
    const { navigate } = await open(auth);
    expect(navigate).toHaveBeenCalledWith(['/login'], { queryParams: { error: 'INVALID_CODE' }, replaceUrl: true });
  });
});
