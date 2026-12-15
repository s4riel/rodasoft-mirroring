import { CallHandler, ExecutionContext, Injectable, Logger, NestInterceptor } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';

/** Requests slower than this are logged at `warn` instead of `log`. */
export const SLOW_REQUEST_MS = 500;

/**
 * Measures every HTTP handler: adds a `Server-Timing: app;dur=<ms>` header (visible in the browser devtools network
 * tab) and logs the route pattern with its duration, so slow routes can be found without an APM.
 */
@Injectable()
export class TimingInterceptor implements NestInterceptor {
  private readonly logger = new Logger('Timing');

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    const http = context.switchToHttp();
    const req = http.getRequest<Request>();
    const res = http.getResponse<Response>();
    const start = process.hrtime.bigint();

    const finish = (status: number) => {
      const ms = Number(process.hrtime.bigint() - start) / 1e6;
      const route = `${req.method} ${req.route?.path ?? req.path}`;
      if (!res.headersSent) res.setHeader('Server-Timing', `app;dur=${ms.toFixed(1)}`);
      const line = `${route} ${status} ${ms.toFixed(1)}ms`;
      if (ms >= SLOW_REQUEST_MS) this.logger.warn(line);
      else this.logger.log(line);
    };

    return next.handle().pipe(
      tap({
        next: () => finish(res.statusCode),
        error: (error: { status?: number }) => finish(error?.status ?? 500),
      }),
    );
  }
}
