import { eq } from 'drizzle-orm';
import { DEFAULT_HOST, DEFAULT_MAIL_PORT } from '@/config/constants';
import { ensureDatabaseReady } from '@/server/database/migrate';
import { mailSettings } from '@/server/database/schema';
import { decryptSecret, encryptSecret } from '@/server/encryption/service';
import {
  DEFAULT_CHAOS_CONFIG,
  mailChaosSchema,
  type MailChaosConfig,
  type MailRoutingRule,
  type MailSettingsPatch,
  type ResolvedMailSettings,
} from './types';

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function ensureGlobalMailSettingsRow(): typeof mailSettings.$inferSelect {
  const { db } = ensureDatabaseReady();
  const existing = db.select().from(mailSettings).where(eq(mailSettings.id, 'global')).get();
  if (existing) return existing;

  const row = {
    id: 'global',
    projectId: null,
    enabled: process.env.CONNECT_MAIL_ENABLED !== 'false',
    host: process.env.CONNECT_MAIL_HOST || DEFAULT_HOST,
    port: Number(process.env.CONNECT_MAIL_PORT || DEFAULT_MAIL_PORT),
    allowRemote: process.env.CONNECT_MAIL_ALLOW_REMOTE === 'true',
    maxSizeMb: Number(process.env.CONNECT_MAIL_MAX_SIZE_MB || 25),
    maxRecipients: 100,
    maxConnections: 50,
    maxMessages: Number(process.env.CONNECT_MAIL_MAX_MESSAGES || 500),
    maxStorageMb: 1024,
    retentionDays: Number(process.env.CONNECT_MAIL_RETENTION_DAYS || 30),
    tlsMode: 'off',
    tlsCertPath: null,
    tlsKeyPath: null,
    authMode: 'none',
    authUsername: null,
    authPasswordEncrypted: null,
    chaosJson: JSON.stringify(DEFAULT_CHAOS_CONFIG),
    routingRulesJson: '[]',
    relayEnabled: false,
    relayHost: null,
    relayPort: 587,
    relaySecure: false,
    relayUsername: null,
    relayPasswordEncrypted: null,
    relayAllowlistJson: '[]',
  };

  db.insert(mailSettings).values(row).onConflictDoNothing().run();
  return db.select().from(mailSettings).where(eq(mailSettings.id, 'global')).get()!;
}

export function getMailSettings(): ResolvedMailSettings {
  const row = ensureGlobalMailSettingsRow();
  const parsedChaos = mailChaosSchema.safeParse(safeJsonParse(row.chaosJson, DEFAULT_CHAOS_CONFIG));
  const chaos: MailChaosConfig = parsedChaos.success ? parsedChaos.data : DEFAULT_CHAOS_CONFIG;

  return {
    id: row.id,
    enabled: row.enabled,
    host: row.host,
    port: row.port,
    hostname: row.hostname || 'connect-mail.local',
    allowRemote: row.allowRemote,
    maxSizeMb: row.maxSizeMb,
    maxRecipients: row.maxRecipients,
    maxConnections: row.maxConnections,
    maxMessages: row.maxMessages,
    maxStorageMb: row.maxStorageMb,
    retentionDays: row.retentionDays,
    trashRetentionDays: row.trashRetentionDays ?? 7,
    unknownRecipientPolicy: (row.unknownRecipientPolicy as ResolvedMailSettings['unknownRecipientPolicy']) || 'capture_all',
    autoCreateMailbox: Boolean(row.autoCreateMailbox),
    defaultDomainId: row.defaultDomainId ?? 'domain_default',
    ipAllowlist: safeJsonParse<string[]>(row.ipAllowlistJson, []),
    rateLimitPerMinute: row.rateLimitPerMinute ?? 120,
    tlsMode: (row.tlsMode as ResolvedMailSettings['tlsMode']) || 'off',
    tlsCertPath: row.tlsCertPath,
    tlsKeyPath: row.tlsKeyPath,
    authMode: (row.authMode as ResolvedMailSettings['authMode']) || 'none',
    authUsername: row.authUsername,
    hasAuthPassword: Boolean(row.authPasswordEncrypted),
    chaos,
    routingRules: safeJsonParse<MailRoutingRule[]>(row.routingRulesJson, []),
    relayEnabled: row.relayEnabled,
    relayHost: row.relayHost,
    relayPort: row.relayPort ?? 587,
    relaySecure: row.relaySecure,
    relayUsername: row.relayUsername,
    hasRelayPassword: Boolean(row.relayPasswordEncrypted),
    relayAllowlist: safeJsonParse<string[]>(row.relayAllowlistJson, []),
    updatedAt: row.updatedAt,
  };
}

export function getMailAuthPassword(): string | null {
  const row = ensureGlobalMailSettingsRow();
  if (!row.authPasswordEncrypted) return null;
  try {
    return decryptSecret(row.authPasswordEncrypted, { aad: 'mail_settings:auth_password' });
  } catch {
    return null;
  }
}

export function getMailRelayPassword(): string | null {
  const row = ensureGlobalMailSettingsRow();
  if (!row.relayPasswordEncrypted) return null;
  try {
    return decryptSecret(row.relayPasswordEncrypted, { aad: 'mail_settings:relay_password' });
  } catch {
    return null;
  }
}

export function updateMailSettings(patch: MailSettingsPatch): {
  settings: ResolvedMailSettings;
  restartRequired: boolean;
} {
  const { db } = ensureDatabaseReady();
  const current = ensureGlobalMailSettingsRow();
  const currentChaos = mailChaosSchema.safeParse(safeJsonParse(current.chaosJson, DEFAULT_CHAOS_CONFIG));
  const mergedChaos: MailChaosConfig = {
    ...(currentChaos.success ? currentChaos.data : DEFAULT_CHAOS_CONFIG),
    ...(patch.chaos || {}),
  };

  // Enforce safe localhost binding unless allowRemote is explicitly true
  const nextAllowRemote = patch.allowRemote ?? current.allowRemote;
  let nextHost = patch.host ?? current.host;
  if (!nextAllowRemote && (nextHost === '0.0.0.0' || nextHost === '::')) {
    nextHost = DEFAULT_HOST;
  }

  const updateFields: Partial<typeof mailSettings.$inferInsert> = {
    updatedAt: new Date().toISOString(),
  };

  if (patch.enabled !== undefined) updateFields.enabled = patch.enabled;
  if (patch.hostname !== undefined) updateFields.hostname = patch.hostname;
  if (patch.host !== undefined || (!nextAllowRemote && nextHost !== current.host)) {
    updateFields.host = nextHost;
  }
  if (patch.port !== undefined) updateFields.port = patch.port;
  if (patch.allowRemote !== undefined) updateFields.allowRemote = patch.allowRemote;
  if (patch.maxSizeMb !== undefined) updateFields.maxSizeMb = patch.maxSizeMb;
  if (patch.maxRecipients !== undefined) updateFields.maxRecipients = patch.maxRecipients;
  if (patch.maxConnections !== undefined) updateFields.maxConnections = patch.maxConnections;
  if (patch.maxMessages !== undefined) updateFields.maxMessages = patch.maxMessages;
  if (patch.maxStorageMb !== undefined) updateFields.maxStorageMb = patch.maxStorageMb;
  if (patch.retentionDays !== undefined) updateFields.retentionDays = patch.retentionDays;
  if (patch.trashRetentionDays !== undefined) updateFields.trashRetentionDays = patch.trashRetentionDays;
  if (patch.unknownRecipientPolicy !== undefined) updateFields.unknownRecipientPolicy = patch.unknownRecipientPolicy;
  if (patch.autoCreateMailbox !== undefined) updateFields.autoCreateMailbox = patch.autoCreateMailbox;
  if (patch.defaultDomainId !== undefined) updateFields.defaultDomainId = patch.defaultDomainId;
  if (patch.ipAllowlist !== undefined) updateFields.ipAllowlistJson = JSON.stringify(patch.ipAllowlist);
  if (patch.rateLimitPerMinute !== undefined) updateFields.rateLimitPerMinute = patch.rateLimitPerMinute;
  if (patch.tlsMode !== undefined) updateFields.tlsMode = patch.tlsMode;
  if (patch.tlsCertPath !== undefined) updateFields.tlsCertPath = patch.tlsCertPath;
  if (patch.tlsKeyPath !== undefined) updateFields.tlsKeyPath = patch.tlsKeyPath;
  if (patch.authMode !== undefined) updateFields.authMode = patch.authMode;
  if (patch.authUsername !== undefined) updateFields.authUsername = patch.authUsername;
  if (patch.authPassword !== undefined) {
    updateFields.authPasswordEncrypted = patch.authPassword
      ? encryptSecret(patch.authPassword, { aad: 'mail_settings:auth_password' })
      : null;
  }
  if (patch.chaos !== undefined) updateFields.chaosJson = JSON.stringify(mergedChaos);
  if (patch.routingRules !== undefined) updateFields.routingRulesJson = JSON.stringify(patch.routingRules);
  if (patch.relayEnabled !== undefined) updateFields.relayEnabled = patch.relayEnabled;
  if (patch.relayHost !== undefined) updateFields.relayHost = patch.relayHost;
  if (patch.relayPort !== undefined) updateFields.relayPort = patch.relayPort;
  if (patch.relaySecure !== undefined) updateFields.relaySecure = patch.relaySecure;
  if (patch.relayUsername !== undefined) updateFields.relayUsername = patch.relayUsername;
  if (patch.relayPassword !== undefined) {
    updateFields.relayPasswordEncrypted = patch.relayPassword
      ? encryptSecret(patch.relayPassword, { aad: 'mail_settings:relay_password' })
      : null;
  }
  if (patch.relayAllowlist !== undefined) {
    updateFields.relayAllowlistJson = JSON.stringify(
      Array.from(new Set(patch.relayAllowlist.map((a) => a.trim().toLowerCase()))),
    );
  }

  const listenerKeys = [
    'enabled', 'host', 'port', 'hostname', 'allowRemote', 'maxSizeMb', 'maxConnections',
    'tlsMode', 'tlsCertPath', 'tlsKeyPath', 'authMode', 'authUsername', 'authPassword',
  ] as const;
  const restartRequired = listenerKeys.some((k) => patch[k] !== undefined);

  db.update(mailSettings).set(updateFields).where(eq(mailSettings.id, 'global')).run();
  return { settings: getMailSettings(), restartRequired };
}

export function matchProjectForMessage(params: {
  rules: MailRoutingRule[];
  toHeader: string;
  fromHeader: string;
  subject: string;
  envelopeTo: string[];
}): string | null {
  for (const rule of params.rules) {
    const needle = rule.pattern.trim().toLowerCase();
    if (!needle) continue;
    let haystack = '';
    if (rule.matchField === 'to') haystack = params.toHeader.toLowerCase();
    else if (rule.matchField === 'from') haystack = params.fromHeader.toLowerCase();
    else if (rule.matchField === 'subject') haystack = params.subject.toLowerCase();
    else haystack = params.envelopeTo.join(' ').toLowerCase();
    if (haystack.includes(needle)) return rule.projectId;
  }
  return null;
}

export function sanitizeAttachmentFilename(filename: string | null | undefined, fallback = 'attachment.bin'): string {
  const base = (filename || fallback)
    .replace(/[\r\n\0/\\:*?"<>|]+/g, '_')
    .replace(/^\.+/, '')
    .trim();
  const safe = base.slice(0, 180);
  return safe || fallback;
}
