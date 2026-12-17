import { z } from 'zod';

const bool = z
  .union([z.boolean(), z.string()])
  .transform((v) => (typeof v === 'boolean' ? v : ['1', 'true', 'yes'].includes(v.toLowerCase())));

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().default(3000),
  API_PUBLIC_URL: z.string().url().default('http://localhost:3000'),
  CORS_ORIGINS: z.string().default('http://localhost:4200'),

  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().default('redis://localhost:6379'),

  JWT_ACCESS_SECRET: z.string().min(16, 'JWT_ACCESS_SECRET must be at least 16 characters'),
  JWT_ACCESS_TTL: z.string().default('15m'),
  JWT_REFRESH_TTL_DAYS: z.coerce.number().int().positive().default(7),
  COOKIE_DOMAIN: z.string().optional(),
  COOKIE_SECURE: bool.default(false),

  GOOGLE_CLIENT_ID: z.string().default(''),
  GOOGLE_CLIENT_SECRET: z.string().default(''),
  GOOGLE_CALLBACK_URL: z.string().default('http://localhost:3000/api/v1/auth/google/callback'),
  GOOGLE_ALLOWED_HD: z.string().default(''),
  /**
   * E-mail + password sign-in is always open to administrators (HU-BC-14). With this on, ANY role may use a password: a development and e2e
   * convenience. Unset: on in development and test, off in production.
   */
  AUTH_PASSWORD_LOGIN_ALL_ROLES: bool.optional(),
  ERP_PUBLIC_URL: z.string().default('http://{company}.localhost:4200'),

  SECRETS_KEY: z.string().default(''),
  /** Local-disk folder for uploads (product photos and datasheets); production uses Cloudinary. */
  STORAGE_LOCAL_DIR: z.string().default('./storage-local'),
  /** `local` for development; `cloudinary` in production (needs the CLOUDINARY_* values). */
  STORAGE_DRIVER: z.enum(['local', 'cloudinary']).default('local'),
  CLOUDINARY_CLOUD_NAME: z.string().default(''),
  CLOUDINARY_API_KEY: z.string().default(''),
  CLOUDINARY_API_SECRET: z.string().default(''),
  /** Root folder in the Cloudinary account; every key is stored under it. */
  CLOUDINARY_FOLDER: z.string().default('rodasoft'),
  /** Where the backups of HU-CFG-07 live: `local` (a folder, development) or `s3` (any S3-compatible bucket: R2, Backblaze, AWS). */
  BACKUP_STORAGE: z.enum(['local', 's3']).default('local'),
  BACKUP_LOCAL_DIR: z.string().default('./backups-local'),
  BACKUP_S3_ENDPOINT: z.string().default(''),
  BACKUP_S3_REGION: z.string().default('auto'),
  BACKUP_S3_BUCKET: z.string().default(''),
  BACKUP_S3_ACCESS_KEY_ID: z.string().default(''),
  BACKUP_S3_SECRET_ACCESS_KEY: z.string().default(''),
  SMTP_URL: z.string().default('smtp://localhost:1025'),
  MAIL_FROM: z.string().default('Rodalaser ERP <no-reply@rodalaser.com.bo>'),
});

export type Env = z.infer<typeof envSchema>;

export function validateEnv(raw: Record<string, unknown>): Env {
  const parsed = envSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment variables:\n${issues}\nCheck .env (copy of .env.example).`);
  }
  return { ...parsed.data, AUTH_PASSWORD_LOGIN_ALL_ROLES: parsed.data.AUTH_PASSWORD_LOGIN_ALL_ROLES ?? parsed.data.NODE_ENV !== 'production' };
}
