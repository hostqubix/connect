import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type Database from 'better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import {
  DEFAULT_GATEWAY_PORT,
  DEFAULT_HOST,
  DEFAULT_RETENTION_DAYS,
  PERMISSIONS,
  ROLE_PERMISSIONS,
} from '@/config/constants';
import { getInstalledPackageRoot } from '@/config/version';
import { getDatabase, type DbInstance } from './client';
import * as schema from './schema';

const PERMISSION_DESCRIPTIONS: Record<string, { category: string; description: string }> = {
  'credentials.manage': { category: 'security', description: 'Manage encrypted credentials and API tokens' },
  'cloudflare.accounts.manage': { category: 'cloudflare', description: 'Connect, sync, and manage Cloudflare accounts' },
  'cloudflare.tunnels.manage': { category: 'cloudflare', description: 'Create, update, configure, and delete tunnels' },
  'cloudflare.dns.manage': { category: 'cloudflare', description: 'Manage Cloudflare DNS records' },
  'projects.execute': { category: 'projects', description: 'Start and stop local project processes' },
  'processes.manage': { category: 'infrastructure', description: 'Manage application and connector processes' },
  'traffic.metadata.view': { category: 'traffic', description: 'View gateway traffic request metadata' },
  'traffic.payload.request.view': { category: 'traffic', description: 'View captured HTTP request payloads' },
  'traffic.payload.response.view': { category: 'traffic', description: 'View captured HTTP response payloads' },
  'logs.export': { category: 'observability', description: 'Export application, API, and traffic logs' },
  'logs.delete': { category: 'observability', description: 'Delete stored logs and payloads' },
  'monitoring.manage': { category: 'monitoring', description: 'Create and edit health monitors and incidents' },
  'backups.manage': { category: 'storage', description: 'Create, verify, and restore backups' },
  'settings.manage': { category: 'settings', description: 'Update application settings and retention' },
  'users.manage': { category: 'security', description: 'Manage local user accounts and roles' },
  'app.reset': { category: 'system', description: 'Reset application setup and data' },
};

export function findMigrationsFolder(): string {
  const candidates: string[] = [];
  try {
    candidates.push(path.join(getInstalledPackageRoot(), 'drizzle'));
  } catch {
    // fallback checks below if running in an unusual test harness
  }
  candidates.push(
    path.resolve(__dirname, '../../drizzle'),
    path.resolve(__dirname, '../../../drizzle'),
    path.resolve(__dirname, '../../../../drizzle'),
  );
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'meta', '_journal.json'))) {
      return dir;
    }
  }
  throw new Error(
    `Could not locate drizzle/ migrations folder. Checked: ${candidates.join(', ')}`,
  );
}

export function seedSystemDefaults(sqlite: Database.Database): void {
  const db = drizzle(sqlite, { schema });

  sqlite.transaction(() => {
    // Seed permissions
    const permIdByName = new Map<string, string>();
    for (const permName of PERMISSIONS) {
      const meta = PERMISSION_DESCRIPTIONS[permName] ?? {
        category: 'general',
        description: permName,
      };
      const existing = db
        .select()
        .from(schema.permissions)
        .where(eqName(schema.permissions.name, permName))
        .get();
      if (existing) {
        permIdByName.set(permName, existing.id);
      } else {
        const id = `perm_${crypto.createHash('sha256').update(permName).digest('hex').slice(0, 12)}`;
        db.insert(schema.permissions)
          .values({
            id,
            name: permName,
            category: meta.category,
            description: meta.description,
          })
          .onConflictDoNothing()
          .run();
        permIdByName.set(permName, id);
      }
    }

    // Seed roles and role_permissions
    const roleDescriptions: Record<string, string> = {
      owner: 'Full access including application reset and user management',
      administrator: 'Manage Cloudflare, projects, monitoring, traffic, and backups',
      viewer: 'Read-only access to dashboard and traffic metadata',
    };

    for (const [roleName, permNames] of Object.entries(ROLE_PERMISSIONS)) {
      const roleId = `role_${roleName}`;
      db.insert(schema.roles)
        .values({
          id: roleId,
          name: roleName,
          description: roleDescriptions[roleName] ?? roleName,
          isSystem: true,
        })
        .onConflictDoNothing()
        .run();

      for (const permName of permNames) {
        const permId = permIdByName.get(permName);
        if (!permId) continue;
        db.insert(schema.rolePermissions)
          .values({ roleId, permissionId: permId })
          .onConflictDoNothing()
          .run();
      }
    }

    // Seed default traffic capture policy (metadata + sanitized headers; opt-in body capture)
    db.insert(schema.trafficCapturePolicies)
      .values({
        id: 'policy_default',
        name: 'Default (Metadata & Sanitized Headers)',
        description:
          'Captures request/response metadata and redacted headers. Request and response bodies require explicit opt-in.',
        mode: 'metadata_and_headers',
        maxRequestBodyBytes: 65536,
        maxResponseBodyBytes: 65536,
        isDefault: true,
      })
      .onConflictDoNothing()
      .run();

    // Seed opt-in body capture preset
    db.insert(schema.trafficCapturePolicies)
      .values({
        id: 'policy_debug_bodies',
        name: 'Debug Bodies (64 KiB, Redacted)',
        description:
          'Explicit opt-in policy capturing redacted text/JSON request and response bodies up to 64 KiB.',
        mode: 'request_and_response',
        maxRequestBodyBytes: 65536,
        maxResponseBodyBytes: 65536,
        isDefault: false,
      })
      .onConflictDoNothing()
      .run();

    // Seed default retention policies
    for (const [category, days] of Object.entries(DEFAULT_RETENTION_DAYS)) {
      db.insert(schema.logRetentionPolicies)
        .values({
          category,
          retentionDays: days,
          enabled: true,
        })
        .onConflictDoNothing()
        .run();
    }

    // Seed default gateway instance record
    db.insert(schema.gatewayInstances)
      .values({
        id: 'gateway_primary',
        name: 'connect-gateway',
        listenHost: process.env.HOSTQUBIX_HOST || DEFAULT_HOST,
        listenPort: Number(process.env.HOSTQUBIX_GATEWAY_PORT || DEFAULT_GATEWAY_PORT),
        status: 'stopped',
      })
      .onConflictDoNothing()
      .run();
  })();
}

import { eq } from 'drizzle-orm';
const eqName = eq;

let migratedPaths = new Set<string>();

export function runMigrations(instance?: DbInstance): void {
  const target = instance ?? getDatabase();
  const migrationsFolder = findMigrationsFolder();
  migrate(target.db, { migrationsFolder });
  seedSystemDefaults(target.sqlite);
  migratedPaths.add(target.filePath);
}

export function ensureDatabaseReady(): DbInstance {
  const instance = getDatabase();
  if (!migratedPaths.has(instance.filePath)) {
    runMigrations(instance);
  }
  return instance;
}

export function resetMigrationCache(): void {
  migratedPaths = new Set<string>();
}
