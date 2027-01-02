import crypto from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { ensureDatabaseReady } from '@/server/database/migrate';
import {
  mailAliases,
  mailDomains,
  mailMailboxes,
} from '@/server/database/schema';
import { decryptSecret, encryptSecret } from '@/server/encryption/service';
import { getMailSettings } from './settings';
import type { MailAliasInfo, MailDomainInfo, MailMailboxInfo } from './types';

export const DEFAULT_DOMAIN_ID = 'domain_default';
export const UNASSIGNED_MAILBOX_ID = 'mailbox_unassigned';

function normalizeEmailAddress(raw: string): string {
  return raw.trim().replace(/^<|>$/g, '').toLowerCase();
}

export function ensureDefaultMailEntities(): void {
  const { db } = ensureDatabaseReady();
  db.insert(mailDomains)
    .values({
      id: DEFAULT_DOMAIN_ID,
      name: 'hostqubix.test',
      status: 'active',
      isDefault: true,
      unknownRecipientPolicy: 'capture_all',
      description: 'Default local development email domain (.test — never uses public DNS)',
    })
    .onConflictDoNothing()
    .run();

  db.insert(mailMailboxes)
    .values({
      id: UNASSIGNED_MAILBOX_ID,
      domainId: DEFAULT_DOMAIN_ID,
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
}

// === DOMAINS ===

export function listMailDomains(): MailDomainInfo[] {
  ensureDefaultMailEntities();
  const { db, sqlite } = ensureDatabaseReady();
  const rows = db.select().from(mailDomains).all();

  return rows
    .map((d) => {
      const mbCount = (sqlite.prepare('SELECT COUNT(*) as cnt FROM mail_mailboxes WHERE domain_id = ?').get(d.id) as { cnt: number }).cnt;
      const alCount = (sqlite.prepare('SELECT COUNT(*) as cnt FROM mail_aliases WHERE domain_id = ?').get(d.id) as { cnt: number }).cnt;
      const msgCount = (
        sqlite
          .prepare(
            'SELECT COUNT(*) as cnt FROM mail_deliveries del JOIN mail_mailboxes mb ON del.mailbox_id = mb.id WHERE mb.domain_id = ? AND del.is_trashed = 0',
          )
          .get(d.id) as { cnt: number }
      ).cnt;

      return {
        id: d.id,
        name: d.name,
        projectId: d.projectId,
        status: (d.status as 'active' | 'disabled') || 'active',
        isDefault: d.isDefault,
        unknownRecipientPolicy: (d.unknownRecipientPolicy as MailDomainInfo['unknownRecipientPolicy']) || 'capture_all',
        catchAllMailboxId: d.catchAllMailboxId,
        description: d.description,
        mailboxCount: mbCount,
        aliasCount: alCount,
        messageCount: msgCount,
        createdAt: d.createdAt,
        updatedAt: d.updatedAt,
      };
    })
    .sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.name.localeCompare(b.name));
}

export function getMailDomain(idOrName: string): MailDomainInfo | null {
  const target = idOrName.trim().toLowerCase();
  return listMailDomains().find((d) => d.id === idOrName || d.name.toLowerCase() === target) ?? null;
}

export function createMailDomain(input: {
  name: string;
  projectId?: string | null;
  description?: string | null;
  status?: 'active' | 'disabled';
  isDefault?: boolean;
  unknownRecipientPolicy?: 'capture_all' | 'catch_all' | 'strict';
  catchAllMailboxId?: string | null;
}): MailDomainInfo {
  const { db } = ensureDatabaseReady();
  const name = input.name.trim().toLowerCase();
  const existing = db.select().from(mailDomains).where(eq(mailDomains.name, name)).get();
  if (existing) {
    throw new Error(`Domain "${name}" already exists.`);
  }
  const id = `dom_${crypto.randomUUID().slice(0, 12)}`;
  const now = new Date().toISOString();
  if (input.isDefault) {
    db.update(mailDomains).set({ isDefault: false, updatedAt: now }).run();
  }
  db.insert(mailDomains)
    .values({
      id,
      name,
      projectId: input.projectId ?? null,
      description: input.description ?? null,
      status: input.status ?? 'active',
      isDefault: Boolean(input.isDefault),
      unknownRecipientPolicy: input.unknownRecipientPolicy ?? 'capture_all',
      catchAllMailboxId: input.catchAllMailboxId ?? null,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  return getMailDomain(id)!;
}

export function updateMailDomain(
  id: string,
  patch: Partial<{
    name: string;
    projectId: string | null;
    description: string | null;
    status: 'active' | 'disabled';
    isDefault: boolean;
    unknownRecipientPolicy: 'capture_all' | 'catch_all' | 'strict';
    catchAllMailboxId: string | null;
  }>,
): MailDomainInfo | null {
  const { db } = ensureDatabaseReady();
  const existing = db.select().from(mailDomains).where(eq(mailDomains.id, id)).get();
  if (!existing) return null;

  const now = new Date().toISOString();
  if (patch.isDefault) {
    db.update(mailDomains).set({ isDefault: false, updatedAt: now }).run();
  }
  const updates: Partial<typeof mailDomains.$inferInsert> = { updatedAt: now };
  if (patch.name !== undefined) updates.name = patch.name.trim().toLowerCase();
  if (patch.projectId !== undefined) updates.projectId = patch.projectId;
  if (patch.description !== undefined) updates.description = patch.description;
  if (patch.status !== undefined) updates.status = patch.status;
  if (patch.isDefault !== undefined) updates.isDefault = patch.isDefault;
  if (patch.unknownRecipientPolicy !== undefined) updates.unknownRecipientPolicy = patch.unknownRecipientPolicy;
  if (patch.catchAllMailboxId !== undefined) updates.catchAllMailboxId = patch.catchAllMailboxId;

  db.update(mailDomains).set(updates).where(eq(mailDomains.id, id)).run();
  return getMailDomain(id);
}

export function deleteMailDomain(id: string): { ok: boolean; error?: string } {
  const { db, sqlite } = ensureDatabaseReady();
  const existing = db.select().from(mailDomains).where(eq(mailDomains.id, id)).get();
  if (!existing) return { ok: false, error: 'Domain not found.' };
  if (existing.id === DEFAULT_DOMAIN_ID || existing.isDefault) {
    return { ok: false, error: 'Cannot delete the default domain. Assign another default domain first.' };
  }
  const mbCount = (sqlite.prepare('SELECT COUNT(*) as cnt FROM mail_mailboxes WHERE domain_id = ?').get(id) as { cnt: number }).cnt;
  if (mbCount > 0) {
    return { ok: false, error: `Domain has ${mbCount} mailbox(es). Delete or move them before deleting this domain.` };
  }
  db.delete(mailDomains).where(eq(mailDomains.id, id)).run();
  return { ok: true };
}

// === MAILBOXES ===

export function listMailboxes(options?: { domainId?: string; projectId?: string; search?: string }): MailMailboxInfo[] {
  ensureDefaultMailEntities();
  const { db, sqlite } = ensureDatabaseReady();
  const domains = new Map(db.select().from(mailDomains).all().map((d) => [d.id, d.name]));
  const rows = db.select().from(mailMailboxes).all();

  const q = options?.search?.trim().toLowerCase() || '';

  return rows
    .filter((mb) => {
      if (options?.domainId && options.domainId !== 'all' && mb.domainId !== options.domainId) return false;
      if (options?.projectId && options.projectId !== 'all' && mb.projectId !== options.projectId) return false;
      if (q && !mb.address.toLowerCase().includes(q) && !mb.displayName.toLowerCase().includes(q)) return false;
      return true;
    })
    .map((mb) => {
      const counts = sqlite
        .prepare(
          `SELECT
            COUNT(*) as total,
            SUM(CASE WHEN d.is_read = 0 AND d.is_trashed = 0 AND d.is_archived = 0 THEN 1 ELSE 0 END) as unread,
            COALESCE(SUM(m.size_bytes), 0) as storage
           FROM mail_deliveries d
           JOIN mail_messages m ON m.id = d.message_id
           WHERE d.mailbox_id = ? AND d.is_trashed = 0`,
        )
        .get(mb.id) as { total: number; unread: number; storage: number };

      return {
        id: mb.id,
        domainId: mb.domainId,
        domainName: domains.get(mb.domainId) ?? 'hostqubix.test',
        projectId: mb.projectId,
        username: mb.username,
        address: mb.address,
        displayName: mb.displayName,
        description: mb.description,
        status: (mb.status as 'active' | 'disabled') || 'active',
        isSystem: mb.isSystem,
        retentionDays: mb.retentionDays,
        maxMessages: mb.maxMessages,
        storageQuotaMb: mb.storageQuotaMb,
        authUsername: mb.authUsername,
        hasAuthPassword: Boolean(mb.authPasswordEncrypted),
        totalMessages: counts.total ?? 0,
        unreadCount: counts.unread ?? 0,
        storageBytes: counts.storage ?? 0,
        lastReceivedAt: mb.lastReceivedAt,
        createdAt: mb.createdAt,
        updatedAt: mb.updatedAt,
      };
    })
    .sort((a, b) => Number(a.isSystem) - Number(b.isSystem) || a.address.localeCompare(b.address));
}

export function getMailbox(idOrAddress: string): MailMailboxInfo | null {
  const target = normalizeEmailAddress(idOrAddress);
  return listMailboxes().find((m) => m.id === idOrAddress || m.address.toLowerCase() === target) ?? null;
}

export function createMailbox(input: {
  displayName: string;
  username: string;
  domainId: string;
  description?: string | null;
  projectId?: string | null;
  status?: 'active' | 'disabled';
  retentionDays?: number;
  maxMessages?: number;
  storageQuotaMb?: number;
  authUsername?: string | null;
  authPassword?: string | null;
}): MailMailboxInfo {
  const { db } = ensureDatabaseReady();
  const domain = db.select().from(mailDomains).where(eq(mailDomains.id, input.domainId)).get();
  if (!domain) throw new Error('Selected email domain does not exist.');

  const username = input.username.trim().toLowerCase();
  const address = `${username}@${domain.name}`.toLowerCase();

  const existingMb = db.select().from(mailMailboxes).where(eq(mailMailboxes.address, address)).get();
  if (existingMb) throw new Error(`Mailbox "${address}" already exists.`);

  const existingAlias = db.select().from(mailAliases).where(eq(mailAliases.address, address)).get();
  if (existingAlias) throw new Error(`Address "${address}" is already registered as an alias.`);

  const id = `mb_${crypto.randomUUID().slice(0, 12)}`;
  const now = new Date().toISOString();
  db.insert(mailMailboxes)
    .values({
      id,
      domainId: domain.id,
      projectId: input.projectId ?? domain.projectId ?? null,
      username,
      address,
      displayName: input.displayName.trim(),
      description: input.description ?? null,
      status: input.status ?? 'active',
      isSystem: false,
      retentionDays: input.retentionDays ?? 30,
      maxMessages: input.maxMessages ?? 500,
      storageQuotaMb: input.storageQuotaMb ?? 256,
      authUsername: input.authUsername ?? null,
      authPasswordEncrypted: input.authPassword
        ? encryptSecret(input.authPassword, { aad: `mail_mailbox:${id}:auth` })
        : null,
      createdAt: now,
      updatedAt: now,
    })
    .run();

  return getMailbox(id)!;
}

export function updateMailbox(
  id: string,
  patch: Partial<{
    displayName: string;
    description: string | null;
    projectId: string | null;
    status: 'active' | 'disabled';
    retentionDays: number;
    maxMessages: number;
    storageQuotaMb: number;
    authUsername: string | null;
    authPassword: string | null;
  }>,
): MailMailboxInfo | null {
  const { db } = ensureDatabaseReady();
  const existing = db.select().from(mailMailboxes).where(eq(mailMailboxes.id, id)).get();
  if (!existing) return null;

  const updates: Partial<typeof mailMailboxes.$inferInsert> = { updatedAt: new Date().toISOString() };
  if (patch.displayName !== undefined) updates.displayName = patch.displayName.trim();
  if (patch.description !== undefined) updates.description = patch.description;
  if (patch.projectId !== undefined) updates.projectId = patch.projectId;
  if (patch.status !== undefined) updates.status = patch.status;
  if (patch.retentionDays !== undefined) updates.retentionDays = patch.retentionDays;
  if (patch.maxMessages !== undefined) updates.maxMessages = patch.maxMessages;
  if (patch.storageQuotaMb !== undefined) updates.storageQuotaMb = patch.storageQuotaMb;
  if (patch.authUsername !== undefined) updates.authUsername = patch.authUsername;
  if (patch.authPassword !== undefined) {
    updates.authPasswordEncrypted = patch.authPassword
      ? encryptSecret(patch.authPassword, { aad: `mail_mailbox:${id}:auth` })
      : null;
  }

  db.update(mailMailboxes).set(updates).where(eq(mailMailboxes.id, id)).run();
  return getMailbox(id);
}

export function verifyMailboxSmtpAuth(username: string, password: string): MailMailboxInfo | null {
  const { db } = ensureDatabaseReady();
  const rows = db.select().from(mailMailboxes).all();
  for (const row of rows) {
    if (row.status !== 'active' || !row.authPasswordEncrypted) continue;
    const expectedUser = row.authUsername || row.address;
    if (expectedUser.toLowerCase() !== username.toLowerCase()) continue;
    try {
      const decrypted = decryptSecret(row.authPasswordEncrypted, { aad: `mail_mailbox:${row.id}:auth` });
      if (
        decrypted.length === password.length &&
        crypto.timingSafeEqual(Buffer.from(decrypted), Buffer.from(password))
      ) {
        return getMailbox(row.id);
      }
    } catch {
      continue;
    }
  }
  return null;
}

// === ALIASES ===

export function listMailAliases(domainId?: string): MailAliasInfo[] {
  const { db } = ensureDatabaseReady();
  const domains = new Map(db.select().from(mailDomains).all().map((d) => [d.id, d.name]));
  const mailboxes = new Map(db.select().from(mailMailboxes).all().map((m) => [m.id, m.address]));
  return db
    .select()
    .from(mailAliases)
    .all()
    .filter((a) => !domainId || domainId === 'all' || a.domainId === domainId)
    .map((a) => ({
      id: a.id,
      domainId: a.domainId,
      domainName: domains.get(a.domainId) ?? 'hostqubix.test',
      address: a.address,
      targetMailboxId: a.targetMailboxId,
      targetMailboxAddress: mailboxes.get(a.targetMailboxId) ?? 'unknown',
      status: (a.status as 'active' | 'disabled') || 'active',
      description: a.description,
      createdAt: a.createdAt,
      updatedAt: a.updatedAt,
    }))
    .sort((a, b) => a.address.localeCompare(b.address));
}

export function createMailAlias(input: {
  domainId: string;
  username: string;
  targetMailboxId: string;
  status?: 'active' | 'disabled';
  description?: string | null;
}): MailAliasInfo {
  const { db } = ensureDatabaseReady();
  const domain = db.select().from(mailDomains).where(eq(mailDomains.id, input.domainId)).get();
  if (!domain) throw new Error('Domain does not exist.');
  const target = db.select().from(mailMailboxes).where(eq(mailMailboxes.id, input.targetMailboxId)).get();
  if (!target) throw new Error('Target mailbox does not exist.');

  const address = `${input.username.trim().toLowerCase()}@${domain.name}`.toLowerCase();
  if (address === target.address.toLowerCase()) {
    throw new Error('Alias cannot point to the exact same email address.');
  }
  if (db.select().from(mailMailboxes).where(eq(mailMailboxes.address, address)).get()) {
    throw new Error(`Address "${address}" is already a mailbox.`);
  }
  if (db.select().from(mailAliases).where(eq(mailAliases.address, address)).get()) {
    throw new Error(`Alias "${address}" already exists.`);
  }

  const id = `ali_${crypto.randomUUID().slice(0, 12)}`;
  const now = new Date().toISOString();
  db.insert(mailAliases)
    .values({
      id,
      domainId: domain.id,
      address,
      targetMailboxId: target.id,
      status: input.status ?? 'active',
      description: input.description ?? null,
      createdAt: now,
      updatedAt: now,
    })
    .run();

  return listMailAliases().find((a) => a.id === id)!;
}

export function updateMailAlias(
  id: string,
  patch: Partial<{ targetMailboxId: string; status: 'active' | 'disabled'; description: string | null }>,
): MailAliasInfo | null {
  const { db } = ensureDatabaseReady();
  const existing = db.select().from(mailAliases).where(eq(mailAliases.id, id)).get();
  if (!existing) return null;

  const updates: Partial<typeof mailAliases.$inferInsert> = { updatedAt: new Date().toISOString() };
  if (patch.targetMailboxId !== undefined) updates.targetMailboxId = patch.targetMailboxId;
  if (patch.status !== undefined) updates.status = patch.status;
  if (patch.description !== undefined) updates.description = patch.description;

  db.update(mailAliases).set(updates).where(eq(mailAliases.id, id)).run();
  return listMailAliases().find((a) => a.id === id) ?? null;
}

export function deleteMailAlias(id: string): boolean {
  const { db } = ensureDatabaseReady();
  const res = db.delete(mailAliases).where(eq(mailAliases.id, id)).run();
  return res.changes > 0;
}

// === CENTRALIZED SMTP RECIPIENT ROUTING ===

export interface RecipientResolution {
  accepted: boolean;
  rejectCode?: number;
  rejectMessage?: string;
  mailboxId?: string;
  domainId?: string | null;
  aliasId?: string | null;
  originalRecipient: string;
  resolvedRecipient?: string;
  routingReason?: 'mailbox' | 'alias' | 'catch_all' | 'capture_all';
}

export function resolveSmtpRecipient(rawRecipient: string): RecipientResolution {
  ensureDefaultMailEntities();
  const { db } = ensureDatabaseReady();
  const address = normalizeEmailAddress(rawRecipient);
  if (!address || !address.includes('@') || address.length > 320) {
    return {
      accepted: false,
      rejectCode: 553,
      rejectMessage: '5.1.3 Invalid recipient address syntax',
      originalRecipient: rawRecipient,
    };
  }

  const domainPart = address.split('@')[1]!;
  const domain = db.select().from(mailDomains).where(eq(mailDomains.name, domainPart)).get();

  // 1. Direct active mailbox match
  const directMb = db.select().from(mailMailboxes).where(eq(mailMailboxes.address, address)).get();
  if (directMb) {
    if (directMb.status !== 'active') {
      return {
        accepted: false,
        rejectCode: 550,
        rejectMessage: `5.2.1 Mailbox "${address}" is disabled`,
        originalRecipient: address,
      };
    }
    return {
      accepted: true,
      mailboxId: directMb.id,
      domainId: directMb.domainId,
      originalRecipient: address,
      resolvedRecipient: directMb.address,
      routingReason: 'mailbox',
    };
  }

  // 2. Active alias match
  const alias = db.select().from(mailAliases).where(eq(mailAliases.address, address)).get();
  if (alias && alias.status === 'active') {
    const targetMb = db.select().from(mailMailboxes).where(eq(mailMailboxes.id, alias.targetMailboxId)).get();
    if (targetMb && targetMb.status === 'active') {
      return {
        accepted: true,
        mailboxId: targetMb.id,
        domainId: alias.domainId,
        aliasId: alias.id,
        originalRecipient: address,
        resolvedRecipient: targetMb.address,
        routingReason: 'alias',
      };
    }
  }

  // 3. Domain policy or global policy
  const settings = getMailSettings();
  const policy = domain?.status === 'active'
    ? (domain.unknownRecipientPolicy as 'capture_all' | 'catch_all' | 'strict')
    : settings.unknownRecipientPolicy;

  if (policy === 'catch_all' && domain?.catchAllMailboxId) {
    const catchMb = db.select().from(mailMailboxes).where(eq(mailMailboxes.id, domain.catchAllMailboxId)).get();
    if (catchMb && catchMb.status === 'active') {
      return {
        accepted: true,
        mailboxId: catchMb.id,
        domainId: domain.id,
        originalRecipient: address,
        resolvedRecipient: catchMb.address,
        routingReason: 'catch_all',
      };
    }
  }

  if (policy === 'strict') {
    return {
      accepted: false,
      rejectCode: 550,
      rejectMessage: `5.1.1 Unknown recipient "${address}" (strict routing enabled)`,
      originalRecipient: address,
      domainId: domain?.id ?? null,
    };
  }

  // 4. Optional auto-create mailbox when explicitly enabled
  if (settings.autoCreateMailbox && domain?.status === 'active') {
    const totalCount = (db.select({ cnt: sql<number>`count(*)` }).from(mailMailboxes).get())?.cnt ?? 0;
    if (totalCount < 250) {
      const localPart = address.split('@')[0]!;
      try {
        const created = createMailbox({
          displayName: localPart,
          username: localPart,
          domainId: domain.id,
          description: 'Auto-created from incoming SMTP recipient',
        });
        return {
          accepted: true,
          mailboxId: created.id,
          domainId: domain.id,
          originalRecipient: address,
          resolvedRecipient: created.address,
          routingReason: 'mailbox',
        };
      } catch {
        // fall through to Unassigned capture-all
      }
    }
  }

  // 5. Default capture-all -> built-in Unassigned mailbox
  return {
    accepted: true,
    mailboxId: UNASSIGNED_MAILBOX_ID,
    domainId: domain?.id ?? DEFAULT_DOMAIN_ID,
    originalRecipient: address,
    resolvedRecipient: 'unassigned@hostqubix.test',
    routingReason: 'capture_all',
  };
}
