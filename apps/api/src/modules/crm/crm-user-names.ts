import type { PrismaService } from '../../common/prisma/prisma.service';

/** The display name of each given user id (empty ids are ignored). */
export async function loadUserNames(prisma: PrismaService, ids: readonly (string | null)[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter((id): id is string => !!id))];
  if (unique.length === 0) return new Map();
  const users = await prisma.user.findMany({ where: { id: { in: unique } }, select: { id: true, name: true } });
  return new Map(users.map((user) => [user.id, user.name]));
}
