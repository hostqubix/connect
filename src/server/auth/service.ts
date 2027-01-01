import crypto from 'node:crypto';
import { and, eq, gt, isNull } from 'drizzle-orm';
import {
  SESSION_REMEMBER_TTL_DAYS,
  SESSION_TTL_HOURS,
  type Permission,
} from '@/config/constants';
import { ensureDatabaseReady } from '@/server/database/migrate';
import {
  permissions,
  recoveryCodes,
  rolePermissions,
  roles,
  sessions,
  twoFactorSettings,
  userRoles,
  users,
} from '@/server/database/schema';
import {
  constantTimeEqual,
  decryptSecret,
  encryptSecret,
  generateRandomToken,
  sha256Hex,
} from '@/server/encryption/service';
import { logAuthEvent } from '@/server/logging/logger';
import { hashPassword, verifyPassword } from './password';
import { verifyTotp } from './totp';

export interface AuthUser {
  id: string;
  fullName: string;
  email: string;
  avatarInitials: string | null;
  roles: string[];
  permissions: Permission[];
  totpEnabled: boolean;
}

export interface SessionRecord {
  sessionId: string;
  user: AuthUser;
  csrfTokenHash: string;
  expiresAt: string;
  rememberMe: boolean;
}

// Bounded in-memory failed login limiter keyed by ip+email (complements DB account lockout)
const loginAttempts = new Map<string, { count: number; resetAt: number }>();
const MAX_IP_ATTEMPTS = 10;
const MAX_RATE_LIMIT_ENTRIES = 5000;
const RATE_WINDOW_MS = 15 * 60 * 1000;

export function clearRateLimitCache(): void {
  loginAttempts.clear();
}

function pruneExpiredLoginAttempts(now: number): void {
  if (loginAttempts.size < 256) return;
  for (const [k, v] of loginAttempts) {
    if (v.resetAt <= now) loginAttempts.delete(k);
  }
  while (loginAttempts.size >= MAX_RATE_LIMIT_ENTRIES) {
    const oldestKey = loginAttempts.keys().next().value;
    if (oldestKey === undefined) break;
    loginAttempts.delete(oldestKey);
  }
}

function checkLoginRateLimit(key: string): boolean {
  const now = Date.now();
  const entry = loginAttempts.get(key);
  if (!entry || entry.resetAt <= now) {
    return true;
  }
  return entry.count < MAX_IP_ATTEMPTS;
}

function recordFailedLoginAttempt(key: string): void {
  const now = Date.now();
  pruneExpiredLoginAttempts(now);
  const entry = loginAttempts.get(key);
  if (!entry || entry.resetAt <= now) {
    loginAttempts.set(key, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return;
  }
  entry.count += 1;
}

function resetLoginAttempts(key: string): void {
  loginAttempts.delete(key);
}

export function getUserRolesAndPermissions(userId: string): {
  roles: string[];
  permissions: Permission[];
} {
  const { db } = ensureDatabaseReady();
  const roleRows = db
    .select({ roleId: roles.id, roleName: roles.name })
    .from(userRoles)
    .innerJoin(roles, eq(userRoles.roleId, roles.id))
    .where(eq(userRoles.userId, userId))
    .all();

  const permSet = new Set<Permission>();
  for (const r of roleRows) {
    const perms = db
      .select({ permName: permissions.name })
      .from(rolePermissions)
      .innerJoin(permissions, eq(rolePermissions.permissionId, permissions.id))
      .where(eq(rolePermissions.roleId, r.roleId))
      .all();
    for (const p of perms) {
      permSet.add(p.permName as Permission);
    }
  }
  return {
    roles: roleRows.map((r) => r.roleName),
    permissions: Array.from(permSet),
  };
}

export function hasPermission(user: AuthUser, required: Permission): boolean {
  return user.permissions.includes(required);
}

export function createSession(params: {
  userId: string;
  rememberMe?: boolean;
  ipAddress?: string | null;
  userAgent?: string | null;
}): { sessionId: string; sessionToken: string; csrfToken: string; expiresAt: string } {
  const { db } = ensureDatabaseReady();
  const sessionId = crypto.randomUUID();
  const sessionToken = generateRandomToken(32);
  const csrfToken = generateRandomToken(24);
  const rememberMe = Boolean(params.rememberMe);
  const ttlMs = rememberMe
    ? SESSION_REMEMBER_TTL_DAYS * 86_400_000
    : SESSION_TTL_HOURS * 3_600_000;
  const expiresAt = new Date(Date.now() + ttlMs).toISOString();

  db.insert(sessions)
    .values({
      id: sessionId,
      userId: params.userId,
      tokenHash: sha256Hex(sessionToken),
      csrfTokenHash: sha256Hex(csrfToken),
      rememberMe,
      ipAddress: params.ipAddress ?? null,
      userAgent: params.userAgent ? params.userAgent.slice(0, 512) : null,
      expiresAt,
      lastSeenAt: new Date().toISOString(),
    })
    .run();

  return { sessionId, sessionToken, csrfToken, expiresAt };
}

export function getSessionFromToken(sessionToken: string | null | undefined): SessionRecord | null {
  if (!sessionToken || sessionToken.length < 20) return null;
  const { db } = ensureDatabaseReady();
  const tokenHash = sha256Hex(sessionToken);
  const nowIso = new Date().toISOString();

  const row = db
    .select({
      sessionId: sessions.id,
      userId: sessions.userId,
      csrfTokenHash: sessions.csrfTokenHash,
      expiresAt: sessions.expiresAt,
      rememberMe: sessions.rememberMe,
      fullName: users.fullName,
      email: users.email,
      avatarInitials: users.avatarInitials,
      isActive: users.isActive,
    })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(
      and(
        eq(sessions.tokenHash, tokenHash),
        isNull(sessions.revokedAt),
        gt(sessions.expiresAt, nowIso),
      ),
    )
    .get();

  if (!row || !row.isActive) return null;

  const { roles: roleList, permissions: permList } = getUserRolesAndPermissions(row.userId);
  const totp = db
    .select({ enabled: twoFactorSettings.enabled })
    .from(twoFactorSettings)
    .where(eq(twoFactorSettings.userId, row.userId))
    .get();

  return {
    sessionId: row.sessionId,
    csrfTokenHash: row.csrfTokenHash,
    expiresAt: row.expiresAt,
    rememberMe: row.rememberMe,
    user: {
      id: row.userId,
      fullName: row.fullName,
      email: row.email,
      avatarInitials: row.avatarInitials,
      roles: roleList,
      permissions: permList,
      totpEnabled: Boolean(totp?.enabled),
    },
  };
}

export function verifyCsrfToken(session: SessionRecord, providedToken: string | null | undefined): boolean {
  if (!providedToken) return false;
  return constantTimeEqual(session.csrfTokenHash, sha256Hex(providedToken));
}

export function revokeSession(sessionId: string): void {
  const { db } = ensureDatabaseReady();
  db.update(sessions)
    .set({ revokedAt: new Date().toISOString() })
    .where(eq(sessions.id, sessionId))
    .run();
}

export function revokeAllUserSessions(userId: string, exceptSessionId?: string): void {
  const { db } = ensureDatabaseReady();
  const userSessions = db
    .select({ id: sessions.id })
    .from(sessions)
    .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)))
    .all();

  const now = new Date().toISOString();
  for (const s of userSessions) {
    if (exceptSessionId && s.id === exceptSessionId) continue;
    db.update(sessions).set({ revokedAt: now }).where(eq(sessions.id, s.id)).run();
  }
}

export function generateRecoveryCodes(userId: string, count = 8): string[] {
  const { db } = ensureDatabaseReady();
  db.delete(recoveryCodes).where(eq(recoveryCodes.userId, userId)).run();
  const plainCodes: string[] = [];
  for (let i = 0; i < count; i++) {
    const raw = crypto.randomBytes(5).toString('hex').toUpperCase();
    const formatted = `${raw.slice(0, 5)}-${raw.slice(5)}`;
    plainCodes.push(formatted);
    db.insert(recoveryCodes)
      .values({
        id: crypto.randomUUID(),
        userId,
        codeHash: sha256Hex(formatted),
      })
      .run();
  }
  return plainCodes;
}

export function consumeRecoveryCode(userId: string, inputCode: string): boolean {
  const { sqlite } = ensureDatabaseReady();
  const normalized = inputCode.trim().toUpperCase();
  const codeHash = sha256Hex(normalized);
  const now = new Date().toISOString();
  // Atomic single-statement consume prevents concurrent double-use race conditions
  const res = sqlite
    .prepare(
      'UPDATE recovery_codes SET used_at = ? WHERE user_id = ? AND code_hash = ? AND used_at IS NULL',
    )
    .run(now, userId, codeHash);
  return res.changes === 1;
}

export async function authenticateUser(params: {
  email: string;
  password: string;
  totpCode?: string;
  recoveryCode?: string;
  rememberMe?: boolean;
  ipAddress?: string | null;
  userAgent?: string | null;
}): Promise<
  | {
      ok: true;
      sessionId: string;
      sessionToken: string;
      csrfToken: string;
      expiresAt: string;
      user: AuthUser;
    }
  | {
      ok: false;
      code: 'INVALID_CREDENTIALS' | 'RATE_LIMITED' | 'TOTP_REQUIRED' | 'INVALID_TOTP' | 'ACCOUNT_LOCKED';
      message: string;
    }
> {
  const { db } = ensureDatabaseReady();
  const normalizedEmail = params.email.trim().toLowerCase();
  const rateKey = `${params.ipAddress || 'local'}:${normalizedEmail}`;

  if (!checkLoginRateLimit(rateKey)) {
    logAuthEvent({
      email: normalizedEmail,
      eventType: 'rate_limited',
      ipAddress: params.ipAddress,
      userAgent: params.userAgent,
      reason: 'Too many failed login attempts from this source.',
    });
    return {
      ok: false,
      code: 'RATE_LIMITED',
      message: 'Too many failed login attempts. Please wait 15 minutes and try again.',
    };
  }

  const userRow = db.select().from(users).where(eq(users.email, normalizedEmail)).get();
  if (!userRow || !userRow.isActive) {
    recordFailedLoginAttempt(rateKey);
    logAuthEvent({
      email: normalizedEmail,
      eventType: 'login_failed',
      ipAddress: params.ipAddress,
      userAgent: params.userAgent,
      reason: 'User not found or inactive',
    });
    return {
      ok: false,
      code: 'INVALID_CREDENTIALS',
      message: 'Invalid email address or password.',
    };
  }

  if (userRow.lockedUntil && new Date(userRow.lockedUntil).getTime() > Date.now()) {
    logAuthEvent({
      userId: userRow.id,
      email: normalizedEmail,
      eventType: 'login_failed',
      ipAddress: params.ipAddress,
      userAgent: params.userAgent,
      reason: 'Account temporarily locked',
    });
    return {
      ok: false,
      code: 'ACCOUNT_LOCKED',
      message: 'Account is temporarily locked due to repeated failed attempts.',
    };
  }

  const passwordValid = await verifyPassword(userRow.passwordHash, params.password);
  if (!passwordValid) {
    recordFailedLoginAttempt(rateKey);
    const nextFailures = userRow.failedLoginCount + 1;
    const lockUntil =
      nextFailures >= 5 ? new Date(Date.now() + 15 * 60_000).toISOString() : null;
    db.update(users)
      .set({
        failedLoginCount: nextFailures,
        lockedUntil: lockUntil,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(users.id, userRow.id))
      .run();

    logAuthEvent({
      userId: userRow.id,
      email: normalizedEmail,
      eventType: 'login_failed',
      ipAddress: params.ipAddress,
      userAgent: params.userAgent,
      reason: 'Invalid password',
    });
    return {
      ok: false,
      code: 'INVALID_CREDENTIALS',
      message: 'Invalid email address or password.',
    };
  }

  // Optional 2FA check
  const totp = db
    .select()
    .from(twoFactorSettings)
    .where(eq(twoFactorSettings.userId, userRow.id))
    .get();

  if (totp?.enabled) {
    if (params.recoveryCode) {
      const used = consumeRecoveryCode(userRow.id, params.recoveryCode);
      if (!used) {
        recordFailedLoginAttempt(rateKey);
        return {
          ok: false,
          code: 'INVALID_TOTP',
          message: 'Invalid or already used recovery code.',
        };
      }
      logAuthEvent({
        userId: userRow.id,
        email: normalizedEmail,
        eventType: 'recovery_used',
        ipAddress: params.ipAddress,
        userAgent: params.userAgent,
      });
    } else if (!params.totpCode) {
      return {
        ok: false,
        code: 'TOTP_REQUIRED',
        message: 'Two-factor authentication code is required.',
      };
    } else {
      const secret = decryptSecret(totp.encryptedSecret, {
        aad: `two_factor_settings:${userRow.id}`,
      });
      const check = verifyTotp(secret, params.totpCode, {
        lastUsedCounter: totp.lastUsedCounter,
      });
      if (!check.valid) {
        recordFailedLoginAttempt(rateKey);
        return {
          ok: false,
          code: 'INVALID_TOTP',
          message: 'Invalid or expired two-factor authentication code.',
        };
      }
      const { sqlite } = ensureDatabaseReady();
      const totpRes = sqlite
        .prepare(
          `UPDATE two_factor_settings
           SET last_used_counter = ?, updated_at = ?
           WHERE id = ? AND (last_used_counter IS NULL OR last_used_counter < ?)`,
        )
        .run(check.matchedCounter, new Date().toISOString(), totp.id, check.matchedCounter);
      if (totpRes.changes !== 1) {
        recordFailedLoginAttempt(rateKey);
        return {
          ok: false,
          code: 'INVALID_TOTP',
          message: 'Two-factor authentication code was already used.',
        };
      }
    }
  }

  resetLoginAttempts(rateKey);
  db.update(users)
    .set({
      failedLoginCount: 0,
      lockedUntil: null,
      lastLoginAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    })
    .where(eq(users.id, userRow.id))
    .run();

  const session = createSession({
    userId: userRow.id,
    rememberMe: params.rememberMe,
    ipAddress: params.ipAddress,
    userAgent: params.userAgent,
  });

  const { roles: roleList, permissions: permList } = getUserRolesAndPermissions(userRow.id);
  logAuthEvent({
    userId: userRow.id,
    email: normalizedEmail,
    eventType: 'login_success',
    ipAddress: params.ipAddress,
    userAgent: params.userAgent,
  });

  return {
    ok: true,
    ...session,
    user: {
      id: userRow.id,
      fullName: userRow.fullName,
      email: userRow.email,
      avatarInitials: userRow.avatarInitials,
      roles: roleList,
      permissions: permList,
      totpEnabled: Boolean(totp?.enabled),
    },
  };
}

export async function changeUserPassword(
  userId: string,
  currentPassword: string,
  newPassword: string,
  keepSessionId?: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const { db } = ensureDatabaseReady();
  const userRow = db.select().from(users).where(eq(users.id, userId)).get();
  if (!userRow) return { ok: false, message: 'User not found.' };

  const valid = await verifyPassword(userRow.passwordHash, currentPassword);
  if (!valid) return { ok: false, message: 'Current password is incorrect.' };

  const newHash = await hashPassword(newPassword);
  db.update(users)
    .set({ passwordHash: newHash, updatedAt: new Date().toISOString() })
    .where(eq(users.id, userId))
    .run();

  revokeAllUserSessions(userId, keepSessionId);
  logAuthEvent({
    userId,
    email: userRow.email,
    eventType: 'password_changed',
  });
  return { ok: true };
}

export function encryptTotpSecretForUser(userId: string, secretBase32: string): string {
  return encryptSecret(secretBase32, { aad: `two_factor_settings:${userId}` });
}
