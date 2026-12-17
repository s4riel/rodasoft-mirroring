/** Contracts of "Mi cuenta" (HU-BC-11, 12): the signed-in person's own profile and sessions. */

export interface AccountProfile {
  name: string;
  email: string;
  avatarUrl: string | null;
  /** Only people who already have a password (the administrators) see the password section (HU-BC-11). */
  hasPassword: boolean;
  role: { id: string; name: string } | null;
  allBranches: boolean;
  branches: { id: string; name: string }[];
  lastLoginAt: string | null;
}

export interface UpdateOwnAccountInput {
  name: string;
}

export interface ChangePasswordInput {
  /** Not needed the first time an administrator sets a password. */
  currentPassword?: string;
  newPassword: string;
}

/** One open sign-in (a refresh-token family). */
export interface AccountSession {
  id: string;
  /** "Chrome · Windows"; null when the browser did not say. */
  device: string | null;
  ip: string | null;
  startedAt: string;
  lastActivityAt: string;
  /** The session making this request. */
  current: boolean;
}
