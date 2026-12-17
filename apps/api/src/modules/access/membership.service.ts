import { Injectable, Optional } from '@nestjs/common';
import type { Permission } from '@rodasoft/domain';
import { CacheService } from '../../common/cache/cache.service';
import { LayeredCache } from '../../common/cache/layered-cache';
import { PrismaService } from '../../common/prisma/prisma.service';

const TTL_MS = 30_000;
const MAX_ENTRIES = 5_000;

/**
 * Effective permissions of a membership. Cached in two layers (a bounded LRU in the process and Redis, shared by every
 * API replica); a role or membership change calls `invalidate`, which clears both and tells the other replicas, with
 * the 30 s TTL as the safety net. Without a `CacheService` (unit tests) it is a process-local cache.
 */
@Injectable()
export class MembershipService {
  private readonly cache;
  private readonly statusCache;

  constructor(
    private readonly prisma: PrismaService,
    @Optional() cacheService?: CacheService,
  ) {
    const options = {
      name: 'membership-permissions',
      ttlMs: TTL_MS,
      maxEntries: MAX_ENTRIES,
      serialize: (value: Set<Permission>) => JSON.stringify([...value]),
      deserialize: (raw: string) => new Set<Permission>(JSON.parse(raw) as Permission[]),
    };
    this.cache = cacheService ? cacheService.create<Set<Permission>>(options) : new LayeredCache<Set<Permission>>(options);
    const statusOptions = {
      name: 'membership-active',
      ttlMs: TTL_MS,
      maxEntries: MAX_ENTRIES,
      serialize: (value: boolean) => (value ? '1' : '0'),
      deserialize: (raw: string) => raw === '1',
    };
    this.statusCache = cacheService ? cacheService.create<boolean>(statusOptions) : new LayeredCache<boolean>(statusOptions);
  }

  async permissions(membershipId: string): Promise<Set<Permission>> {
    return this.cache.get(membershipId, async () => {
      const m = await this.prisma.membership.findUnique({
        where: { id: membershipId },
        select: { status: true, role: { select: { permissions: { select: { permissionKey: true } } } } },
      });
      return new Set<Permission>(m && m.status === 'ACTIVE' && m.role ? m.role.permissions.map((p) => p.permissionKey as Permission) : []);
    });
  }

  /** Whether the membership (and its person) is ACTIVE: a deactivated user's access token stops working at once, not when it expires. */
  async isActive(membershipId: string): Promise<boolean> {
    return this.statusCache.get(membershipId, async () => {
      const m = await this.prisma.membership.findUnique({ where: { id: membershipId }, select: { status: true, user: { select: { status: true } } } });
      return m?.status === 'ACTIVE' && m.user.status === 'ACTIVE';
    });
  }

  /** Branches the membership may operate; null means every branch (allBranches). Unknown membership: none. */
  async operableBranchIds(membershipId: string): Promise<string[] | null> {
    const m = await this.prisma.membership.findUnique({
      where: { id: membershipId },
      select: { allBranches: true, branches: { select: { branchId: true } } },
    });
    if (!m) return [];
    return m.allBranches ? null : m.branches.map((b) => b.branchId);
  }

  invalidate(membershipId?: string) {
    // fire and forget: callers are synchronous and the local layer is cleared before the first await
    void this.cache.invalidate(membershipId);
    void this.statusCache.invalidate(membershipId);
  }
}
