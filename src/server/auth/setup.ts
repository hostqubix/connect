import crypto from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { APP_NAME, APP_VERSION } from '@/config/constants';
import { ensureDatabaseReady } from '@/server/database/migrate';
import {
  applicationRuntimeState,
  applicationSettings,
  encryptionKeyMetadata,
  userRoles,
  users,
} from '@/server/database/schema';
import { loadOrInitializeMasterKey } from '@/server/encryption/key-store';
import { logAudit, logSystemEvent } from '@/server/logging/logger';
import { hashPassword, validatePasswordStrength } from './password';
import { createSession, generateRecoveryCodes, getUserRolesAndPermissions, type AuthUser } from './service';

export interface SetupStatus {
  completed: boolean;
  hasAdminUser: boolean;
  completedAt: string | null;
}

export function getSetupStatus(): SetupStatus {
  const { db } = ensureDatabaseReady();
  const userCountRow = db
    .select({ count: sql<number>`count(*)` })
    .from(users)
    .get();
  const hasAdminUser = Number(userCountRow?.count ?? 0) > 0;

  const stateRow = db
    .select()
    .from(applicationRuntimeState)
    .where(eq(applicationRuntimeState.key, 'setup_completed'))
    .get();

  let completed = false;
  let completedAt: string | null = null;
  if (stateRow) {
    try {
      const parsed = JSON.parse(stateRow.valueJson) as { completed?: boolean; completedAt?: string };
      completed = Boolean(parsed.completed);
      completedAt = parsed.completedAt ?? null;
    } catch {
      completed = false;
    }
  }

  return {
    completed: completed && hasAdminUser,
    hasAdminUser,
    completedAt,
  };
}

export interface CompleteSetupInput {
  fullName: string;
  email: string;
  password: string;
  appName?: string;
  timezone?: string;
  theme?: 'light' | 'dark' | 'system';
  dashboardPort?: number;
  logRetentionDays?: number;
  autoStart?: boolean;
  defaultMonitoringIntervalSeconds?: number;
  ipAddress?: string | null;
  userAgent?: string | null;
}

export async function completeInitialSetup(input: CompleteSetupInput): Promise<{
  user: AuthUser;
  recoveryCodes: string[];
  sessionId: string;
  sessionToken: string;
  csrfToken: string;
  expiresAt: string;
  keyId: string;
  keySource: string;
}> {
  const strength = validatePasswordStrength(input.password);
  if (!strength.ok) {
    throw new Error(strength.error || 'Password does not meet complexity requirements.');
  }

  const passwordHash = await hashPassword(input.password);
  const keyMaterial = loadOrInitializeMasterKey();

  const { db, sqlite } = ensureDatabaseReady();
  const normalizedEmail = input.email.trim().toLowerCase();
  const trimmedName = input.fullName.trim();
  const initials = trimmedName
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('');

  const userId = crypto.randomUUID();
  const now = new Date().toISOString();

  // Execute setup atomically in an immediate SQLite transaction to prevent concurrent initialization
  sqlite.transaction(() => {
    const existingCount = sqlite
      .prepare('SELECT COUNT(*) as cnt FROM users')
      .get() as { cnt: number };
    const existingSetup = sqlite
      .prepare("SELECT value_json FROM application_runtime_state WHERE key = 'setup_completed'")
      .get() as { value_json: string } | undefined;

    if (existingCount.cnt > 0 || existingSetup) {
      throw new Error('Application setup has already been completed.');
    }

    db.insert(users)
      .values({
        id: userId,
        fullName: trimmedName,
        email: normalizedEmail,
        passwordHash,
        isActive: true,
        avatarInitials: initials || 'HQ',
        lastLoginAt: now,
      })
      .run();

    db.insert(userRoles)
      .values({
        userId,
        roleId: 'role_owner',
      })
      .run();

    db.insert(encryptionKeyMetadata)
      .values({
        keyId: keyMaterial.keyId,
        algorithm: 'aes-256-gcm',
        storageSource: keyMaterial.source,
        isActive: true,
      })
      .onConflictDoNothing()
      .run();

    const settingsToPersist: Array<[string, unknown, string]> = [
      ['app.name', input.appName?.trim() || APP_NAME, 'general'],
      ['app.timezone', input.timezone || 'UTC', 'general'],
      ['app.theme', input.theme || 'dark', 'general'],
      ['app.dashboardPort', input.dashboardPort ?? 3080, 'general'],
      ['app.logRetentionDays', input.logRetentionDays ?? 30, 'retention'],
      ['app.autoStart', Boolean(input.autoStart), 'lifecycle'],
      ['monitoring.defaultIntervalSeconds', input.defaultMonitoringIntervalSeconds ?? 60, 'monitoring'],
    ];

    for (const [key, value, category] of settingsToPersist) {
      db.insert(applicationSettings)
        .values({
          key,
          valueJson: JSON.stringify(value),
          category,
          updatedBy: userId,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: applicationSettings.key,
          set: { valueJson: JSON.stringify(value), updatedBy: userId, updatedAt: now },
        })
        .run();
    }

    db.insert(applicationRuntimeState)
      .values({
        key: 'setup_completed',
        valueJson: JSON.stringify({
          completed: true,
          completedAt: now,
          version: APP_VERSION,
          ownerUserId: userId,
        }),
        updatedAt: now,
      })
      .run();
  }).immediate();

  const codes = generateRecoveryCodes(userId, 8);
  const session = createSession({
    userId,
    rememberMe: true,
    ipAddress: input.ipAddress,
    userAgent: input.userAgent,
  });

  const { roles: roleList, permissions: permList } = getUserRolesAndPermissions(userId);
  logAudit({
    userId,
    action: 'setup.completed',
    resourceType: 'application',
    outcome: 'success',
    ipAddress: input.ipAddress,
    metadata: { email: normalizedEmail, keyId: keyMaterial.keyId, keySource: keyMaterial.source },
  });
  logSystemEvent({
    eventType: 'setup_completed',
    source: 'web',
    message: `Initial setup completed for ${normalizedEmail}`,
  });

  return {
    user: {
      id: userId,
      fullName: trimmedName,
      email: normalizedEmail,
      avatarInitials: initials || 'HQ',
      roles: roleList,
      permissions: permList,
      totpEnabled: false,
    },
    recoveryCodes: codes,
    ...session,
    keyId: keyMaterial.keyId,
    keySource: keyMaterial.source,
  };
}
