import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type Database from 'better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import {
  DEFAULT_GATEWAY_PORT,
  DEFAULT_HOST,
  DEFAULT_MAIL_PORT,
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

    // Seed default local SMTP capture settings (localhost-only, capture-only)
    db.insert(schema.mailSettings)
      .values({
        id: 'global',
        enabled: process.env.CONNECT_MAIL_ENABLED !== 'false',
        host: process.env.CONNECT_MAIL_HOST || DEFAULT_HOST,
        port: Number(process.env.CONNECT_MAIL_PORT || DEFAULT_MAIL_PORT),
        allowRemote: process.env.CONNECT_MAIL_ALLOW_REMOTE === 'true',
        maxSizeMb: Number(process.env.CONNECT_MAIL_MAX_SIZE_MB || 25),
        maxMessages: Number(process.env.CONNECT_MAIL_MAX_MESSAGES || 500),
        retentionDays: Number(process.env.CONNECT_MAIL_RETENTION_DAYS || 30),
        defaultDomainId: 'domain_default',
      })
      .onConflictDoNothing()
      .run();

    // Seed default local email domain and built-in Unassigned capture-all mailbox
    db.insert(schema.mailDomains)
      .values({
        id: 'domain_default',
        name: 'hostqubix.test',
        status: 'active',
        isDefault: true,
        unknownRecipientPolicy: 'capture_all',
        description: 'Default local development email domain (.test — never uses public DNS)',
      })
      .onConflictDoNothing()
      .run();

    db.insert(schema.mailMailboxes)
      .values({
        id: 'mailbox_unassigned',
        domainId: 'domain_default',
        username: 'unassigned',
        address: 'unassigned@hostqubix.test',
        displayName: 'Unassigned',
        description: 'Built-in capture-all mailbox for legacy messages and unmatched local recipients.',
        status: 'active',
        isSystem: true,
        retentionDays: 30,
        maxMessages: 1000,
        storageQuotaMb: 512,
      })
      .onConflictDoNothing()
      .run();

    // Non-destructive backfill: attach any legacy mail_messages without deliveries to Unassigned mailbox
    const orphanMsgs = sqlite
      .prepare(
        `SELECT m.id, m.smtp_envelope_to_json, m.to_addresses_json, m.is_read, m.is_starred, m.tags_json, m.received_at
         FROM mail_messages m
         WHERE NOT EXISTS (SELECT 1 FROM mail_deliveries d WHERE d.message_id = m.id)`,
      )
      .all() as Array<{
        id: string;
        smtp_envelope_to_json: string;
        to_addresses_json: string;
        is_read: number;
        is_starred: number;
        tags_json: string;
        received_at: string;
      }>;
    for (const msg of orphanMsgs) {
      let rcpt = 'unassigned@hostqubix.test';
      try {
        const envList = JSON.parse(msg.smtp_envelope_to_json || '[]') as string[];
        const toList = JSON.parse(msg.to_addresses_json || '[]') as string[];
        rcpt = envList[0] || toList[0] || rcpt;
      } catch {
        // ignore
      }
      db.insert(schema.mailDeliveries)
        .values({
          id: `del_legacy_${msg.id}`,
          messageId: msg.id,
          mailboxId: 'mailbox_unassigned',
          originalRecipient: rcpt,
          resolvedRecipient: 'unassigned@hostqubix.test',
          routingReason: 'legacy',
          isRead: Boolean(msg.is_read),
          isStarred: Boolean(msg.is_starred),
          tagsJson: msg.tags_json || '[]',
          deliveredAt: msg.received_at,
        })
        .onConflictDoNothing()
        .run();
    }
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
