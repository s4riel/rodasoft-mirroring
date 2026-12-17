# Backlog · Access (HU-BC)

Scope: ERP staff users only (no store customer accounts). Sign-in already exists (HU-BC-01…10, see `settings.md` for HU-CFG-02). This file adds the self-service stories (HU-BC-11, 12) and the access model: **everyone signs in with Google, people register themselves and an administrator approves them (HU-BC-14); administrators may also sign in with e-mail + password.** E-mail invitation and e-mail password reset are removed (no auth e-mails).

**IDs:** these three IDs were chosen here because no backlog file covered the stories. Check the Common base rows of the Sheet ("Rodalaser Product Backlog v2") for an existing HU-BC ID that matches before the commit message names them; rename here if one does.

## Status summary

| Story | Name | Status |
| ----- | ---- | ------ |
| HU-BC-11 | Mi cuenta | Implemented, not committed (password change only for people who have a password; Google link withdrawn by HU-BC-14) |
| HU-BC-12 | Sesiones activas | Implemented, not committed |
| HU-BC-13 | Bloqueo por intentos fallidos | Implemented, not committed (without the e-mail) |
| HU-BC-14 | Registro con Google y aprobación de usuarios | Implemented, not committed |

## HU-BC-11 · Mi cuenta

As a signed-in user I see and manage my own account without an administrator.

- Route `/account` (shell, title "Mi cuenta"), opened from the user menu of the header ("Mi cuenta" / "Cerrar sesión").
- Profile: name (editable), e-mail (read-only), role, branches, last sign-in, avatar.
- Sign-in: read-only line ("Google (correo)", or "Google o correo y contraseña" when the person has a password).
- Password: the section only shows to people who already have a password (the administrators): current password, new (`PASSWORD_MIN = 10`, letters and digits) and repeat. A change closes every other session and keeps the current one. A **first** password can only be set for administrators (`PASSWORD_LOGIN_ADMIN_ONLY` otherwise). ~~Google link/unlink~~ withdrawn by HU-BC-14.
- Audit: `account.update`, `account.password.change`.
- API: `GET/PATCH /account`, `POST /account/password`. No extra permission: own data only.

## HU-BC-12 · Sesiones activas

- `GET /account/sessions`: one row per open refresh-token family (device parsed from the User-Agent, IP, start, last activity, `current`).
- `DELETE /account/sessions/:familyId` (not the current one) and `DELETE /account/sessions` (all the others). Audit `account.session.revoke`.
- The current session is known from the `fid` claim of the access token (the refresh cookie only travels to `/api/v1/auth`).
- Deactivating a user closes their sessions in the company; a non-ACTIVE membership is refused with `ACCOUNT_DISABLED` by `PermissionsGuard`, so an access token already issued stops working at once.
- Admin: `POST /settings/users/:id/sessions/revoke` ("Cerrar sesiones" in Configuración › Usuarios), audit `settings.user.sessions.revoke`.

## HU-BC-13 · Bloqueo por intentos fallidos

Applies to the e-mail + password sign-in (administrators) and sends **no e-mail**.

- Settings `auth.lockout.maxAttempts` (5) and `auth.lockout.minutes` (15), in Parámetros.
- Failed password attempts per e-mail (known or not) are counted in Redis (`login-fail:<sha256(email)>`); at the limit the e-mail is locked (`login-lock:<hash>`) and sign-in answers `ACCOUNT_LOCKED` (429, `details.retryAfterSeconds`), even for the right password. A success clears the counter. Audit `auth.login.locked`.
- Admin: `POST /settings/users/:id/unlock` ("Desbloquear", `settings.users.manage`), `lockedUntil` in the users list and the "Bloqueado" chip. Audit `settings.user.unlock`.
- `POST /auth/login` also keeps the 8 attempts per minute and IP throttle.

## HU-BC-14 · Registro con Google y aprobación de usuarios

Replaces the invitation part of HU-CFG-02. Google is the way in for everyone; administrators also keep e-mail + password.

**Sign-in**
- "Continuar con Google" is the primary button. Any **verified** Google account may ask for access to a company (optional `GOOGLE_ALLOWED_HD` still restricts the Workspace domain).
- The e-mail + password form is always there, as a secondary "Acceso de administradores" section. `POST /auth/login` is always available. A **wrong password answers `INVALID_CREDENTIALS` first, whatever the role** (roles cannot be probed). With the right password only an ACTIVE membership whose role is an administrator role (`isAdminRole`) gets a session; anyone else gets 403 `PASSWORD_LOGIN_ADMIN_ONLY`, audited as `auth.login.failed`. A demoted administrator keeps the hash but can no longer use it.
- `AUTH_PASSWORD_LOGIN_ALL_ROLES` is only the dev/test exception (any role may use a password). Unset: true in development/test, false in production; no boot failure.
- No "¿Olvidaste tu contraseña?" and no e-mail reset. **Recovery without e-mail:** an administrator with `settings.roles.manage` uses "Contraseña temporal" on another administrator in Usuarios (confirm dialog; the 16-character password is shown once; audit `settings.user.password.set`; that user's sessions close and the lock lifts; `POST /settings/users/:id/password`). If nobody can sign in: `pnpm auth:set-password <email>` (prompts for the password without echo, never logs it; only for active administrators; closes their sessions; audit `auth.password.cli`).
- First Google sign-in with no membership here: the user is created (name and avatar from Google) and a `PENDING` membership (`requestedAt`, audit `auth.access.request`) without role; the callback redirects to `/access-pending?error=ACCESS_PENDING`. Repeating it creates no duplicate. `REJECTED` → `ACCESS_REJECTED`, `INACTIVE` → `ACCOUNT_DISABLED`, `ACTIVE` → session (the first success links `googleSub` and avatar; this also bootstraps the seeded administrator by e-mail).
- Cap: setting `auth.pendingRequestsMax` (default 50, Parámetros › Acceso y seguridad); more pending requests answer `TOO_MANY_PENDING_REQUESTS`.
- `/access-pending` (public): pending "Tu solicitud de acceso fue enviada. Un administrador debe habilitar tu cuenta y asignarte un rol.", rejected "Tu solicitud fue rechazada. Contacta al administrador."; buttons "Volver a intentar" (Google) and "Volver al inicio de sesión".

**Administration** (Configuración › Usuarios, `settings.users.manage`)
- Statuses `ACTIVE | PENDING | REJECTED | INACTIVE`; `Membership.roleId` is nullable (a pending or rejected request has no role and no permissions).
- "Solicitudes pendientes" block (avatar, name, e-mail, requested date) with "Habilitar" (role required, scope) and "Rechazar" (confirm); badge with the pending count on the Usuarios tab; the Resumen "Usuarios" row is "Atención" while requests wait.
- API: `GET /settings/users?status=PENDING`, `GET /settings/users/pending-count`, `POST /settings/users/:id/approve {roleId, allBranches, branchIds}` (audit `settings.user.approve`, `approvedBy/At`; a role is only handed out if its permissions are among the approver's own, unless they hold `settings.roles.manage`; two administrators acting on the same request at once: only the first wins, the other gets `NOT_PENDING`; a disabled user cannot be approved: `USER_DISABLED`), `POST /settings/users/:id/reject` (audit `settings.user.reject`), `DELETE /settings/users/:id/request` (a rejected request, so the person can ask again), `reactivate` only INACTIVE → ACTIVE.
- The Google callback is throttled (20 per minute and IP). No e-mails are sent for any of this; auth e-mails are off.

**Seeds:** `seed.ts` / `seed-staging.ts` keep the administrator password (dev and e2e); `seed-production.ts` creates the administrator with `SEED_ADMIN_EMAIL` and `SEED_ADMIN_PASSWORD` (also signs in with the Google account of the same e-mail), ACTIVE in the Administrador role.
