import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { lastValueFrom, of, throwError } from 'rxjs';
import { TimingInterceptor } from './timing.interceptor';

function context(headersSent = false) {
  const res = { statusCode: 200, headersSent, setHeader: jest.fn() };
  const req = { method: 'GET', path: '/x', route: { path: '/inventory/products' } };
  const ctx = {
    getType: () => 'http',
    switchToHttp: () => ({ getRequest: () => req, getResponse: () => res }),
  } as unknown as ExecutionContext;
  return { ctx, res };
}

describe('TimingInterceptor', () => {
  it('sets the Server-Timing header on success', async () => {
    const { ctx, res } = context();
    const handler: CallHandler = { handle: () => of('ok') };
    await lastValueFrom(new TimingInterceptor().intercept(ctx, handler));
    expect(res.setHeader).toHaveBeenCalledWith('Server-Timing', expect.stringMatching(/^app;dur=\d+(\.\d)?$/));
  });

  it('does not touch headers already sent (streamed downloads)', async () => {
    const { ctx, res } = context(true);
    await lastValueFrom(new TimingInterceptor().intercept(ctx, { handle: () => of(1) }));
    expect(res.setHeader).not.toHaveBeenCalled();
  });

  it('measures failing handlers and rethrows', async () => {
    const { ctx, res } = context();
    const handler: CallHandler = { handle: () => throwError(() => ({ status: 404 })) };
    await expect(lastValueFrom(new TimingInterceptor().intercept(ctx, handler))).rejects.toEqual({ status: 404 });
    expect(res.setHeader).toHaveBeenCalled();
  });
});
