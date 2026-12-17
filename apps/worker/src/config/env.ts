import { z } from 'zod';

export const workerEnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().default('redis://localhost:6379'),
  SMTP_URL: z.string().default('smtp://localhost:1025'),
  MAIL_FROM: z.string().default('Rodalaser ERP <no-reply@rodalaser.com.bo>'),
  /** Same key as the API: the sealed mail credentials of each company open with it. */
  SECRETS_KEY: z.string().default(''),
  /** Backups (HU-CFG-07). The daily one runs at `BACKUP_CRON` (La Paz time); `false` turns it off, "Respaldar ahora" still works. */
  BACKUP_ENABLED: z
    .union([z.boolean(), z.string()])
    .transform((v) => (typeof v === 'boolean' ? v : !['0', 'false', 'no'].includes(v.toLowerCase())))
    .default(true),
  BACKUP_CRON: z.string().default('0 3 * * *'),
  BACKUP_RETENTION_DAYS: z.coerce.number().int().positive().default(30),
  /** The `pg_dump` program; a wrapper such as `docker compose exec -T postgres pg_dump` works too. Needs version 17 or newer. */
  BACKUP_PG_DUMP_CMD: z.string().default('pg_dump'),
  /** The database to dump; the connection of the worker when empty. */
  BACKUP_DATABASE_URL: z.string().default(''),
  BACKUP_STORAGE: z.enum(['local', 's3']).default('local'),
  BACKUP_LOCAL_DIR: z.string().default('./backups-local'),
  BACKUP_S3_ENDPOINT: z.string().default(''),
  BACKUP_S3_REGION: z.string().default('auto'),
  BACKUP_S3_BUCKET: z.string().default(''),
  BACKUP_S3_ACCESS_KEY_ID: z.string().default(''),
  BACKUP_S3_SECRET_ACCESS_KEY: z.string().default(''),
  /** Who is told by e-mail when a backup fails. Empty: nobody. */
  BACKUP_ALERT_EMAIL: z.string().default(''),
  OUTBOX_BATCH: z.coerce.number().int().positive().default(50),
});

export type WorkerEnv = z.infer<typeof workerEnvSchema>;

export function validateWorkerEnv(raw: Record<string, unknown>): WorkerEnv {
  const parsed = workerEnvSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(
      'Invalid environment variables for the worker:\n' +
        parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n'),
    );
  }
  return parsed.data;
}
