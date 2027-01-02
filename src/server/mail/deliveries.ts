import fs from 'node:fs';
import { desc, eq, inArray } from 'drizzle-orm';
import { ensureDatabaseReady } from '@/server/database/migrate';
import {
  mailAttachments,
  mailDeliveries,
  mailDomains,
  mailEvents,
  mailMailboxes,
  mailMessages,
  mailSmtpSessions,
} from '@/server/database/schema';
import { getAppPaths, getDirectorySizeBytes, resolveSafeChildPath } from '@/server/storage/paths';
import { sanitizeEmailHtml } from './analyzer';
import { ensureDefaultMailEntities, listMailAliases, listMailDomains, listMailboxes, UNASSIGNED_MAILBOX_ID } from './routing';
import { getMailSettings } from './settings';
import { recordMailEvent } from './storage';
import type {
  MailAnalysisResult,
  MailAttachmentInfo,
  MailDeliveryDetail,
  MailDeliverySummary,
  MailMimeNode,
} from './types';

function safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export type MailFolder = 'inbox' | 'unread' | 'starred' | 'archived' | 'trash' | 'all';

export interface ListDeliveriesOptions {
  mailboxId?: string;
  domainId?: string;
  projectId?: string;
  folder?: MailFolder;
  search?: string;
  from?: string;
  to?: string;
  subject?: string;
  tag?: string;
  hasAttachments?: boolean;
  dateFrom?: string;
  dateTo?: string;
  minSizeBytes?: number;
  maxSizeBytes?: number;
  sort?: 'asc' | 'desc';
  limit?: number;
  offset?: number;
}

export function listMailDeliveries(options: ListDeliveriesOptions = {}): {
  deliveries: MailDeliverySummary[];
  total: number;
  unreadCount: number;
  folderCounts: Record<MailFolder, number>;
} {
  ensureDefaultMailEntities();
  const { db } = ensureDatabaseReady();

  const domains = new Map(db.select().from(mailDomains).all().map((d) => [d.id, d.name]));
  const mailboxes = new Map(db.select().from(mailMailboxes).all().map((m) => [m.id, m]));
  const messages = new Map(db.select().from(mailMessages).all().map((m) => [m.id, m]));
  const allDeliveries = db.select().from(mailDeliveries).all();

  const folderCounts: Record<MailFolder, number> = {
    inbox: 0,
    unread: 0,
    starred: 0,
    archived: 0,
    trash: 0,
    all: 0,
  };

  const scoped = allDeliveries.filter((d) => {
    const mb = mailboxes.get(d.mailboxId);
    const msg = messages.get(d.messageId);
    if (!mb || !msg) return false;
    if (options.mailboxId && options.mailboxId !== 'all' && d.mailboxId !== options.mailboxId) return false;
    if (options.domainId && options.domainId !== 'all' && mb.domainId !== options.domainId) return false;
    if (options.projectId && options.projectId !== 'all' && mb.projectId !== options.projectId && msg.projectId !== options.projectId) return false;
    return true;
  });

  for (const d of scoped) {
    if (d.isTrashed) {
      folderCounts.trash++;
    } else {
      folderCounts.all++;
      if (d.isArchived) folderCounts.archived++;
      else folderCounts.inbox++;
      if (!d.isRead && !d.isArchived) folderCounts.unread++;
      if (d.isStarred) folderCounts.starred++;
    }
  }

  const folder = options.folder ?? 'inbox';
  const search = options.search?.trim().toLowerCase() || '';
  const fromQ = options.from?.trim().toLowerCase() || '';
  const toQ = options.to?.trim().toLowerCase() || '';
  const subjectQ = options.subject?.trim().toLowerCase() || '';
  const tagQ = options.tag?.trim().toLowerCase() || '';

  const filtered = scoped.filter((d) => {
    const msg = messages.get(d.messageId)!;
    if (folder === 'trash') {
      if (!d.isTrashed) return false;
    } else {
      if (d.isTrashed) return false;
      if (folder === 'inbox' && d.isArchived) return false;
      if (folder === 'unread' && (d.isRead || d.isArchived)) return false;
      if (folder === 'starred' && !d.isStarred) return false;
      if (folder === 'archived' && !d.isArchived) return false;
    }

    if (search) {
      const hay = `${msg.subject} ${msg.fromHeader} ${msg.toHeader} ${msg.snippet} ${d.originalRecipient} ${d.resolvedRecipient}`.toLowerCase();
      if (!hay.includes(search)) return false;
    }
    if (fromQ && !`${msg.fromHeader} ${msg.smtpEnvelopeFrom}`.toLowerCase().includes(fromQ)) return false;
    if (toQ && !`${msg.toHeader} ${d.originalRecipient} ${d.resolvedRecipient}`.toLowerCase().includes(toQ)) return false;
    if (subjectQ && !msg.subject.toLowerCase().includes(subjectQ)) return false;
    if (tagQ) {
      const tags = safeParseJson<string[]>(d.tagsJson, []);
      if (!tags.some((t) => t.toLowerCase() === tagQ)) return false;
    }
    if (options.hasAttachments && msg.attachmentCount <= 0) return false;
    if (options.dateFrom && d.deliveredAt < options.dateFrom) return false;
    if (options.dateTo && d.deliveredAt > options.dateTo) return false;
    if (options.minSizeBytes !== undefined && msg.sizeBytes < options.minSizeBytes) return false;
    if (options.maxSizeBytes !== undefined && msg.sizeBytes > options.maxSizeBytes) return false;
    return true;
  });

  filtered.sort((a, b) => {
    const cmp = a.deliveredAt.localeCompare(b.deliveredAt) || a.id.localeCompare(b.id);
    return options.sort === 'asc' ? cmp : -cmp;
  });

  const limit = Math.max(1, Math.min(options.limit ?? 50, 200));
  const offset = Math.max(0, options.offset ?? 0);
  const pageRows = filtered.slice(offset, offset + limit);

  const deliveries: MailDeliverySummary[] = pageRows.map((d) => {
    const mb = mailboxes.get(d.mailboxId)!;
    const msg = messages.get(d.messageId)!;
    return {
      deliveryId: d.id,
      messageId: msg.id,
      mailboxId: mb.id,
      mailboxAddress: mb.address,
      mailboxDisplayName: mb.displayName,
      domainName: domains.get(mb.domainId) ?? 'hostqubix.test',
      originalRecipient: d.originalRecipient,
      resolvedRecipient: d.resolvedRecipient,
      routingReason: d.routingReason,
      fromAddress: msg.fromAddress,
      fromName: msg.fromName,
      fromHeader: msg.fromHeader,
      toHeader: msg.toHeader,
      subject: msg.subject,
      snippet: msg.snippet,
      sizeBytes: msg.sizeBytes,
      attachmentCount: msg.attachmentCount,
      hasRemoteImages: msg.hasRemoteImages,
      isRead: d.isRead,
      isStarred: d.isStarred,
      isArchived: d.isArchived,
      isTrashed: d.isTrashed,
      tags: safeParseJson<string[]>(d.tagsJson, []),
      deliveredAt: d.deliveredAt,
      receivedAt: msg.receivedAt,
    };
  });

  return {
    deliveries,
    total: filtered.length,
    unreadCount: folderCounts.unread,
    folderCounts,
  };
}

export function getMailDeliveryDetail(
  deliveryId: string,
  options: { allowRemoteImages?: boolean } = {},
): MailDeliveryDetail | null {
  const { db } = ensureDatabaseReady();
  const d = db.select().from(mailDeliveries).where(eq(mailDeliveries.id, deliveryId)).get();
  if (!d) return null;

  const mb = db.select().from(mailMailboxes).where(eq(mailMailboxes.id, d.mailboxId)).get();
  const msg = db.select().from(mailMessages).where(eq(mailMessages.id, d.messageId)).get();
  if (!mb || !msg) return null;

  const dom = db.select().from(mailDomains).where(eq(mailDomains.id, mb.domainId)).get();
  const attRows = db.select().from(mailAttachments).where(eq(mailAttachments.messageId, msg.id)).all();
  const attachments: MailAttachmentInfo[] = attRows.map((a) => ({
    id: a.id,
    messageId: a.messageId,
    filename: a.filename,
    contentType: a.contentType,
    contentId: a.contentId,
    contentDisposition: a.contentDisposition,
    sizeBytes: a.sizeBytes,
    sha256: a.sha256,
    isInline: a.isInline,
    downloadUrl: `/api/mail/attachments/${encodeURIComponent(a.id)}`,
  }));

  const sanitizedHtml = msg.htmlBody
    ? sanitizeEmailHtml(msg.htmlBody, { allowRemoteImages: options.allowRemoteImages, attachments })
    : null;

  // Compute prev/next delivery inside same mailbox
  const siblingIds = db
    .select({ id: mailDeliveries.id, deliveredAt: mailDeliveries.deliveredAt })
    .from(mailDeliveries)
    .where(eq(mailDeliveries.mailboxId, mb.id))
    .orderBy(desc(mailDeliveries.deliveredAt), desc(mailDeliveries.id))
    .all()
    .map((r) => r.id);
  const idx = siblingIds.indexOf(d.id);

  return {
    deliveryId: d.id,
    messageId: msg.id,
    mailboxId: mb.id,
    mailboxAddress: mb.address,
    mailboxDisplayName: mb.displayName,
    domainName: dom?.name ?? 'hostqubix.test',
    originalRecipient: d.originalRecipient,
    resolvedRecipient: d.resolvedRecipient,
    routingReason: d.routingReason,
    fromAddress: msg.fromAddress,
    fromName: msg.fromName,
    fromHeader: msg.fromHeader,
    toHeader: msg.toHeader,
    subject: msg.subject,
    snippet: msg.snippet,
    sizeBytes: msg.sizeBytes,
    attachmentCount: msg.attachmentCount,
    hasRemoteImages: msg.hasRemoteImages,
    isRead: d.isRead,
    isStarred: d.isStarred,
    isArchived: d.isArchived,
    isTrashed: d.isTrashed,
    tags: safeParseJson<string[]>(d.tagsJson, []),
    deliveredAt: d.deliveredAt,
    receivedAt: msg.receivedAt,
    smtpEnvelopeFrom: msg.smtpEnvelopeFrom,
    smtpEnvelopeTo: safeParseJson<string[]>(msg.smtpEnvelopeToJson, []),
    ccHeader: msg.ccHeader,
    bccHeader: msg.bccHeader,
    replyToHeader: msg.replyToHeader,
    messageIdHeader: msg.messageIdHeader,
    dateHeader: msg.dateHeader,
    htmlBody: msg.htmlBody,
    sanitizedHtml,
    textBody: msg.textBody,
    headers: safeParseJson<Record<string, string | string[]>>(msg.headersJson, {}),
    mimeStructure: safeParseJson<MailMimeNode[]>(msg.mimeStructureJson, []),
    analysis: safeParseJson<MailAnalysisResult>(msg.analysisJson, {
      score: 100,
      hasHtml: Boolean(msg.htmlBody),
      hasText: Boolean(msg.textBody),
      htmlSizeBytes: 0,
      textSizeBytes: 0,
      attachmentTotalBytes: 0,
      imageCount: 0,
      remoteImageCount: 0,
      missingAltCount: 0,
      linkCount: 0,
      suspiciousLinks: [],
      issues: [],
    }),
    sessionMeta: safeParseJson<Record<string, unknown>>(msg.sessionMetaJson, {}),
    attachments,
    rawUrl: `/api/mail/messages/${encodeURIComponent(msg.id)}/raw`,
    prevDeliveryId: idx > 0 ? siblingIds[idx - 1]! : null,
    nextDeliveryId: idx >= 0 && idx < siblingIds.length - 1 ? siblingIds[idx + 1]! : null,
  };
}

export function updateMailDelivery(
  deliveryId: string,
  patch: {
    isRead?: boolean;
    isStarred?: boolean;
    isArchived?: boolean;
    isTrashed?: boolean;
    tags?: string[];
  },
): boolean {
  const { db } = ensureDatabaseReady();
  const existing = db.select().from(mailDeliveries).where(eq(mailDeliveries.id, deliveryId)).get();
  if (!existing) return false;
  const now = new Date().toISOString();
  const updates: Partial<typeof mailDeliveries.$inferInsert> = { updatedAt: now };
  if (patch.isRead !== undefined) updates.isRead = patch.isRead;
  if (patch.isStarred !== undefined) updates.isStarred = patch.isStarred;
  if (patch.isArchived !== undefined) updates.isArchived = patch.isArchived;
  if (patch.isTrashed !== undefined) {
    updates.isTrashed = patch.isTrashed;
    updates.deletedAt = patch.isTrashed ? now : null;
  }
  if (patch.tags !== undefined) {
    updates.tagsJson = JSON.stringify(
      Array.from(new Set(patch.tags.map((t) => t.trim().toLowerCase()).filter(Boolean).slice(0, 20))),
    );
  }
  db.update(mailDeliveries).set(updates).where(eq(mailDeliveries.id, deliveryId)).run();
  return true;
}

function cleanupUnreferencedSharedMessages(candidateMessageIds: string[]): number {
  const { db } = ensureDatabaseReady();
  const paths = getAppPaths();
  let removed = 0;

  for (const msgId of Array.from(new Set(candidateMessageIds))) {
    const remaining = db
      .select({ id: mailDeliveries.id })
      .from(mailDeliveries)
      .where(eq(mailDeliveries.messageId, msgId))
      .all();
    if (remaining.length > 0) continue;

    const msg = db.select().from(mailMessages).where(eq(mailMessages.id, msgId)).get();
    if (!msg) continue;

    db.delete(mailMessages).where(eq(mailMessages.id, msgId)).run();
    if (msg.rawStoragePath) {
      try {
        const rawPath = resolveSafeChildPath(paths.mailRawDir, msg.rawStoragePath);
        if (fs.existsSync(rawPath)) fs.rmSync(rawPath, { force: true });
      } catch {
        // ignore
      }
    }
    try {
      const attDir = resolveSafeChildPath(paths.mailAttachmentsDir, msgId);
      if (fs.existsSync(attDir)) fs.rmSync(attDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
    removed++;
  }

  return removed;
}

/**
 * Permanently deletes a single mailbox delivery. Shared message content and
 * attachments are ONLY removed when no other mailbox delivery references them.
 */
export function deleteMailDeliveryPermanently(deliveryId: string): { deleted: boolean; sharedRemoved: boolean } {
  const { db } = ensureDatabaseReady();
  const existing = db.select().from(mailDeliveries).where(eq(mailDeliveries.id, deliveryId)).get();
  if (!existing) return { deleted: false, sharedRemoved: false };

  db.delete(mailDeliveries).where(eq(mailDeliveries.id, deliveryId)).run();
  const sharedCount = cleanupUnreferencedSharedMessages([existing.messageId]);
  recordMailEvent({
    eventType: 'deleted',
    messageId: existing.messageId,
    mailboxId: existing.mailboxId,
    summary: `Permanently deleted delivery ${deliveryId}${sharedCount > 0 ? ' and unreferenced message content' : ' (shared message retained for other mailbox)'}`,
  });
  return { deleted: true, sharedRemoved: sharedCount > 0 };
}

export function bulkMailDeliveries(params: {
  action:
    | 'mark_read'
    | 'mark_unread'
    | 'star'
    | 'unstar'
    | 'archive'
    | 'unarchive'
    | 'trash'
    | 'restore'
    | 'delete'
    | 'add_tag'
    | 'remove_tag';
  ids: string[];
  tag?: string;
}): { affected: number; sharedRemoved: number } {
  const { db } = ensureDatabaseReady();
  const uniqueIds = Array.from(new Set(params.ids));
  if (uniqueIds.length === 0) return { affected: 0, sharedRemoved: 0 };
  const now = new Date().toISOString();

  if (params.action === 'delete') {
    const rows = db
      .select({ id: mailDeliveries.id, messageId: mailDeliveries.messageId })
      .from(mailDeliveries)
      .where(inArray(mailDeliveries.id, uniqueIds))
      .all();
    db.delete(mailDeliveries).where(inArray(mailDeliveries.id, uniqueIds)).run();
    const sharedRemoved = cleanupUnreferencedSharedMessages(rows.map((r) => r.messageId));
    return { affected: rows.length, sharedRemoved };
  }

  if (params.action === 'add_tag' || params.action === 'remove_tag') {
    const cleanTag = (params.tag || '').trim().toLowerCase();
    if (!cleanTag) return { affected: 0, sharedRemoved: 0 };
    const rows = db
      .select({ id: mailDeliveries.id, tagsJson: mailDeliveries.tagsJson })
      .from(mailDeliveries)
      .where(inArray(mailDeliveries.id, uniqueIds))
      .all();
    for (const row of rows) {
      const set = new Set(safeParseJson<string[]>(row.tagsJson, []));
      if (params.action === 'add_tag') set.add(cleanTag);
      else set.delete(cleanTag);
      db.update(mailDeliveries)
        .set({ tagsJson: JSON.stringify(Array.from(set).slice(0, 20)), updatedAt: now })
        .where(eq(mailDeliveries.id, row.id))
        .run();
    }
    return { affected: rows.length, sharedRemoved: 0 };
  }

  const fieldMap: Record<string, Partial<typeof mailDeliveries.$inferInsert>> = {
    mark_read: { isRead: true },
    mark_unread: { isRead: false },
    star: { isStarred: true },
    unstar: { isStarred: false },
    archive: { isArchived: true },
    unarchive: { isArchived: false },
    trash: { isTrashed: true, deletedAt: now },
    restore: { isTrashed: false, deletedAt: null },
  };
  const res = db
    .update(mailDeliveries)
    .set({ ...fieldMap[params.action], updatedAt: now })
    .where(inArray(mailDeliveries.id, uniqueIds))
    .run();
  return { affected: res.changes, sharedRemoved: 0 };
}

export function clearMailboxInbox(mailboxId: string, permanent = true): { deleted: number; sharedRemoved: number } {
  const { db } = ensureDatabaseReady();
  const rows = db
    .select({ id: mailDeliveries.id, messageId: mailDeliveries.messageId })
    .from(mailDeliveries)
    .where(eq(mailDeliveries.mailboxId, mailboxId))
    .all();
  if (rows.length === 0) return { deleted: 0, sharedRemoved: 0 };

  if (permanent) {
    db.delete(mailDeliveries).where(eq(mailDeliveries.mailboxId, mailboxId)).run();
    const sharedRemoved = cleanupUnreferencedSharedMessages(rows.map((r) => r.messageId));
    recordMailEvent({
      eventType: 'cleared',
      mailboxId,
      summary: `Cleared ${rows.length} delivery(ies) from mailbox ${mailboxId}`,
    });
    return { deleted: rows.length, sharedRemoved };
  }

  const now = new Date().toISOString();
  db.update(mailDeliveries)
    .set({ isTrashed: true, deletedAt: now, updatedAt: now })
    .where(eq(mailDeliveries.mailboxId, mailboxId))
    .run();
  return { deleted: rows.length, sharedRemoved: 0 };
}

export function deleteMailboxSafely(mailboxId: string): { ok: boolean; error?: string; sharedRemoved?: number } {
  const { db } = ensureDatabaseReady();
  if (mailboxId === UNASSIGNED_MAILBOX_ID) {
    return { ok: false, error: 'Cannot delete the built-in Unassigned capture-all mailbox.' };
  }
  const existing = db.select().from(mailMailboxes).where(eq(mailMailboxes.id, mailboxId)).get();
  if (!existing) return { ok: false, error: 'Mailbox not found.' };

  const delRows = db
    .select({ messageId: mailDeliveries.messageId })
    .from(mailDeliveries)
    .where(eq(mailDeliveries.mailboxId, mailboxId))
    .all();

  db.delete(mailMailboxes).where(eq(mailMailboxes.id, mailboxId)).run();
  const sharedRemoved = cleanupUnreferencedSharedMessages(delRows.map((r) => r.messageId));

  recordMailEvent({
    eventType: 'mailbox',
    mailboxId,
    domainId: existing.domainId,
    summary: `Deleted mailbox "${existing.address}" (${delRows.length} deliveries removed, ${sharedRemoved} shared messages cleaned)`,
  });
  return { ok: true, sharedRemoved };
}

export function getMailOverview() {
  ensureDefaultMailEntities();
  const { db, sqlite } = ensureDatabaseReady();
  const paths = getAppPaths();
  const settings = getMailSettings();
  const mailboxes = listMailboxes();
  const domains = listMailDomains();
  const aliases = listMailAliases();

  const totalMessages = (sqlite.prepare('SELECT COUNT(*) as cnt FROM mail_messages').get() as { cnt: number }).cnt;
  const totalDeliveries = (sqlite.prepare('SELECT COUNT(*) as cnt FROM mail_deliveries WHERE is_trashed = 0').get() as { cnt: number }).cnt;
  const unreadCount = (sqlite.prepare('SELECT COUNT(*) as cnt FROM mail_deliveries WHERE is_read = 0 AND is_trashed = 0 AND is_archived = 0').get() as { cnt: number }).cnt;
  const todayIso = `${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`;
  const receivedToday = (sqlite.prepare('SELECT COUNT(*) as cnt FROM mail_messages WHERE received_at >= ?').get(todayIso) as { cnt: number }).cnt;
  const errorCountToday = (sqlite.prepare("SELECT COUNT(*) as cnt FROM mail_events WHERE severity = 'error' AND created_at >= ?").get(todayIso) as { cnt: number }).cnt;

  const storageBytes = getDirectorySizeBytes(paths.mailRawDir) + getDirectorySizeBytes(paths.mailAttachmentsDir);
  const recentEvents = db.select().from(mailEvents).orderBy(desc(mailEvents.createdAt)).limit(12).all();
  const recentErrors = db.select().from(mailEvents).where(eq(mailEvents.severity, 'error')).orderBy(desc(mailEvents.createdAt)).limit(5).all();

  return {
    settings: {
      enabled: settings.enabled,
      host: settings.host,
      port: settings.port,
      tlsMode: settings.tlsMode,
      authMode: settings.authMode,
      unknownRecipientPolicy: settings.unknownRecipientPolicy,
      chaosEnabled: settings.chaos.enabled,
    },
    counts: {
      totalMailboxes: mailboxes.length,
      activeMailboxes: mailboxes.filter((m) => m.status === 'active').length,
      totalDomains: domains.length,
      totalAliases: aliases.length,
      totalMessages,
      totalDeliveries,
      unreadCount,
      receivedToday,
      errorCountToday,
      storageBytes,
    },
    recentMailboxes: mailboxes.slice(0, 6),
    recentEvents,
    recentErrors,
  };
}

export function listMailLogs(options?: {
  severity?: string;
  eventType?: string;
  mailboxId?: string;
  domainId?: string;
  sessionId?: string;
  limit?: number;
}) {
  const { db } = ensureDatabaseReady();
  const all = db.select().from(mailEvents).orderBy(desc(mailEvents.createdAt)).limit(500).all();
  const filtered = all.filter((e) => {
    if (options?.severity && options.severity !== 'all' && e.severity !== options.severity) return false;
    if (options?.eventType && options.eventType !== 'all' && e.eventType !== options.eventType) return false;
    if (options?.mailboxId && options.mailboxId !== 'all' && e.mailboxId !== options.mailboxId) return false;
    if (options?.domainId && options.domainId !== 'all' && e.domainId !== options.domainId) return false;
    if (options?.sessionId && e.sessionId !== options.sessionId) return false;
    return true;
  });
  const limit = Math.max(1, Math.min(options?.limit ?? 100, 300));
  const sessions = db.select().from(mailSmtpSessions).orderBy(desc(mailSmtpSessions.startedAt)).limit(50).all();
  return { events: filtered.slice(0, limit), total: filtered.length, sessions };
}
