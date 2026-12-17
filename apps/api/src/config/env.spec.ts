import { validateEnv } from './env';

const base = { JWT_ACCESS_SECRET: 'a'.repeat(32), JWT_REFRESH_SECRET: 'b'.repeat(32), DATABASE_URL: 'postgresql://u:p@localhost:5432/db' };

describe('AUTH_PASSWORD_LOGIN_ALL_ROLES', () => {
  it('is on in development and test, off in production, with no boot failure', () => {
    expect(validateEnv({ ...base, NODE_ENV: 'development' }).AUTH_PASSWORD_LOGIN_ALL_ROLES).toBe(true);
    expect(validateEnv({ ...base, NODE_ENV: 'test' }).AUTH_PASSWORD_LOGIN_ALL_ROLES).toBe(true);
    expect(validateEnv({ ...base, NODE_ENV: 'production' }).AUTH_PASSWORD_LOGIN_ALL_ROLES).toBe(false);
  });

  it('can be set explicitly', () => {
    expect(validateEnv({ ...base, NODE_ENV: 'development', AUTH_PASSWORD_LOGIN_ALL_ROLES: 'false' }).AUTH_PASSWORD_LOGIN_ALL_ROLES).toBe(false);
    expect(validateEnv({ ...base, NODE_ENV: 'production', AUTH_PASSWORD_LOGIN_ALL_ROLES: 'true' }).AUTH_PASSWORD_LOGIN_ALL_ROLES).toBe(true);
  });
});
