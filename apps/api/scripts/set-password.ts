/**
 * Sets the password of an administrator (recovery without e-mail, HU-BC-14):
 *
 *   pnpm auth:set-password admin@company.com
 *
 * Asks for the password twice without showing it; it is never printed or logged. Reads DATABASE_URL (and REDIS_URL to lift a lockout).
 * For production run it from your PC against the public URL, like the production seed (see docs/deployment.md).
 */
import { PrismaClient } from '@prisma/client';
import Redis from 'ioredis';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { sha256 } from '../src/common/security/secrets.service';
import { PASSWORD_HELP, setAdministratorPassword } from '../src/modules/auth/set-password';

/** Reads one line from the terminal without echoing what is typed. */
function askHidden(question: string): Promise<string> {
  let muted = false;
  const output = new Writable({
    write(chunk, _encoding, callback) {
      if (!muted) process.stdout.write(chunk);
      callback();
    },
  });
  const rl = createInterface({ input: process.stdin, output, terminal: true });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write('\n');
      resolve(answer);
    });
    muted = true;
  });
}

const MESSAGES = {
  WEAK_PASSWORD: `The password is too weak: ${PASSWORD_HELP}.`,
  USER_NOT_FOUND: 'No user has that e-mail.',
  NOT_AN_ADMINISTRATOR: 'That user is not an active administrator: only administrators sign in with a password.',
} as const;

async function main() {
  const email = process.argv[2]?.trim();
  if (!email) {
    console.error('Usage: pnpm auth:set-password <email>');
    process.exit(1);
  }
  const password = await askHidden(`New password for ${email} (${PASSWORD_HELP}): `);
  if (password !== (await askHidden('Repeat it: '))) {
    console.error('The passwords do not match.');
    process.exit(1);
  }
  const prisma = new PrismaClient();
  try {
    const result = await setAdministratorPassword(prisma, email, password);
    if (!result.ok) {
      console.error(MESSAGES[result.reason]);
      process.exit(1);
    }
    const redisUrl = process.env['REDIS_URL'];
    if (redisUrl) {
      const redis = new Redis(redisUrl, { lazyConnect: true, maxRetriesPerRequest: 1 });
      try {
        const key = sha256(email.toLowerCase());
        await redis.connect();
        await redis.del(`login-fail:${key}`, `login-lock:${key}`);
      } catch {
        console.warn('Redis is not reachable: a lockout, if any, ends by itself.');
      } finally {
        redis.disconnect();
      }
    }
    console.log('Password updated. Their open sessions were closed.');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
