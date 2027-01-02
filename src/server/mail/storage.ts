import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { and, asc, desc, eq, gte, inArray, like, lte, or } from 'drizzle-orm';
import { ensureDatabaseReady } from '@/server/database/migrate';
import { mailAttachments, mailDeliveries, mailEvents, mailMailboxes, mailMessages } from '@/server/database/schema';
import { ensureAppDirectories, getAppPaths, getDirectorySizeBytes, resolveSafeChildPath } from '@/server/storage/paths';
import { analyzeEmailMessage, buildSnippet, detectRemoteImages, sanitizeEmailHtml } from './analyzer';
import { getMailSettings, sanitizeAttachmentFilename } from './settings';
import type {
  MailAnalysisResult,
  MailAttachmentInfo,
  MailMessageDetail,
  MailMessageSummary,
  MailMimeNode,
  MailStats,
} from './types';

function safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function recordMailEvent(params: {
  eventType: 'received' | 'deleted' | 'cleared' | 'error' | 'relay' | 'config' | 'chaos' | 'routing' | 'mailbox' | 'domain' | 'alias';
  severity?: 'info' | 'warn' | 'error';
  messageId?: string | null;
  mailboxId?: string | null;
  domainId?: string | null;
  sessionId?: string | null;
  summary: string;
  metadata?: Record<string, unknown>;
}): void {
  try {
    const { db } = ensureDatabaseReady();
    db.insert(mailEvents)
      .values({
        id: crypto.randomUUID(),
        eventType: params.eventType,
        severity: params.severity ?? 'info',
        messageId: params.messageId ?? null,
        mailboxId: params.mailboxId ?? null,
        domainId: params.domainId ?? null,
        sessionId: params.sessionId ?? null,
        summary: params.summary.slice(0, 500),
        metadataJson: JSON.stringify(params.metadata ?? {}),
      })
      .run();
  } catch {
    // non-fatal event recording
  }
}

function toSummary(row: typeof mailMessages.$inferSelect): MailMessageSummary {
  return {
    id: row.id,
    projectId: row.projectId,
    fromAddress: row.fromAddress,
    fromName: row.fromName,
    fromHeader: row.fromHeader,
    toHeader: row.toHeader,
    toAddresses: safeParseJson<string[]>(row.toAddressesJson, []),
    smtpEnvelopeFrom: row.smtpEnvelopeFrom,
    smtpEnvelopeTo: safeParseJson<string[]>(row.smtpEnvelopeToJson, []),
    subject: row.subject,
    snippet: row.snippet,
    sizeBytes: row.sizeBytes,
    isRead: row.isRead,
    isStarred: row.isStarred,
    tags: safeParseJson<string[]>(row.tagsJson, []),
    attachmentCount: row.attachmentCount,
    hasRemoteImages: row.hasRemoteImages,
    receivedAt: row.receivedAt,
    createdAt: row.createdAt,
  };
}

function toAttachmentInfo(row: typeof mailAttachments.$inferSelect): MailAttachmentInfo {
  return {
    id: row.id,
    messageId: row.messageId,
    filename: row.filename,
    contentType: row.contentType,
    contentId: row.contentId,
    contentDisposition: row.contentDisposition,
    sizeBytes: row.sizeBytes,
    sha256: row.sha256,
    isInline: row.isInline,
    downloadUrl: `/api/mail/attachments/${encodeURIComponent(row.id)}`,
  };
}

export interface PersistCapturedEmailInput {
  messageId: string;
  projectId: string | null;
  smtpEnvelopeFrom: string;
  smtpEnvelopeTo: string[];
  fromHeader: string;
  fromAddress: string;
  fromName: string;
  toHeader: string;
  toAddresses: string[];
  ccHeader: string;
  bccHeader: string;
  replyToHeader: string;
  subject: string;
  messageIdHeader: string | null;
  dateHeader: string | null;
  htmlBody: string | null;
  textBody: string | null;
  headers: Record<string, string | string[]>;
  mimeStructure: MailMimeNode[];
  rawFileSourcePath: string;
  sizeBytes: number;
  sessionMeta: Record<string, unknown>;
  sessionId?: string | null;
  deliveries?: Array<{
    mailboxId: string;
    domainId?: string | null;
    aliasId?: string | null;
    originalRecipient: string;
    resolvedRecipient: string;
    routingReason: 'mailbox' | 'alias' | 'catch_all' | 'capture_all';
  }>;
  attachments: Array<{
    filename: string | null | undefined;
    contentType: string;
    contentId: string | null;
    contentDisposition: string;
    content: Buffer;
    isInline: boolean;
  }>;
}

export function persistCapturedEmail(input: PersistCapturedEmailInput): MailMessageSummary {
  const paths = ensureAppDirectories();
  const { db, sqlite } = ensureDatabaseReady();
  const now = new Date().toISOString();

  // Move spool raw .eml into durable mail/raw/<id>.eml
  const rawFilename = `${input.messageId}.eml`;
  const rawDest = resolveSafeChildPath(paths.mailRawDir, rawFilename);
  try {
    fs.renameSync(input.rawFileSourcePath, rawDest);
  } catch {
    fs.copyFileSync(input.rawFileSourcePath, rawDest);
    fs.rmSync(input.rawFileSourcePath, { force: true });
  }
  if (process.platform !== 'win32') {
    try {
      fs.chmodSync(rawDest, 0o600);
    } catch {
      // ignore
    }
  }

  // Persist attachment files under mail/attachments/<messageId>/<attachmentId>-<safeName>
  const messageAttDir = resolveSafeChildPath(paths.mailAttachmentsDir, input.messageId);
  const storedAttachments: Array<typeof mailAttachments.$inferInsert> = [];
  let attachmentTotalBytes = 0;

  try {
    if (input.attachments.length > 0) {
      fs.mkdirSync(messageAttDir, { recursive: true, mode: 0o700 });
    }
    for (const att of input.attachments) {
      const attId = crypto.randomUUID();
      const safeName = sanitizeAttachmentFilename(att.filename);
      const relPath = path.join(input.messageId, `${attId}-${safeName}`);
      const fullPath = resolveSafeChildPath(paths.mailAttachmentsDir, relPath);
      fs.writeFileSync(fullPath, att.content, { mode: 0o600 });
      const sha256 = crypto.createHash('sha256').update(att.content).digest('hex');
      attachmentTotalBytes += att.content.length;
      storedAttachments.push({
        id: attId,
        messageId: input.messageId,
        filename: safeName,
        contentType: att.contentType || 'application/octet-stream',
        contentId: att.contentId,
        contentDisposition: att.contentDisposition || (att.isInline ? 'inline' : 'attachment'),
        sizeBytes: att.content.length,
        storagePath: relPath,
        sha256,
        isInline: att.isInline,
      });
    }

    const analysis = analyzeEmailMessage({
      subject: input.subject,
      fromHeader: input.fromHeader,
      messageIdHeader: input.messageIdHeader,
      htmlBody: input.htmlBody,
      textBody: input.textBody,
      attachmentTotalBytes,
    });
    const hasRemoteImages = detectRemoteImages(input.htmlBody).length > 0;
    const snippet = buildSnippet(input.textBody, input.htmlBody);

    sqlite.transaction(() => {
      db.insert(mailMessages)
        .values({
          id: input.messageId,
          projectId: input.projectId,
          smtpEnvelopeFrom: input.smtpEnvelopeFrom,
          smtpEnvelopeToJson: JSON.stringify(input.smtpEnvelopeTo),
          fromHeader: input.fromHeader,
          fromAddress: input.fromAddress,
          fromName: input.fromName,
          toHeader: input.toHeader,
          toAddressesJson: JSON.stringify(input.toAddresses),
          ccHeader: input.ccHeader,
          bccHeader: input.bccHeader,
          replyToHeader: input.replyToHeader,
          subject: input.subject,
          snippet,
          messageIdHeader: input.messageIdHeader,
          dateHeader: input.dateHeader,
          receivedAt: now,
          htmlBody: input.htmlBody,
          textBody: input.textBody,
          headersJson: JSON.stringify(input.headers),
          rawStoragePath: rawFilename,
          mimeStructureJson: JSON.stringify(input.mimeStructure),
          sizeBytes: input.sizeBytes,
          isRead: false,
          isStarred: false,
          tagsJson: '[]',
          attachmentCount: storedAttachments.length,
          hasRemoteImages,
          analysisJson: JSON.stringify(analysis),
          sessionMetaJson: JSON.stringify(input.sessionMeta),
          createdAt: now,
          updatedAt: now,
        })
        .run();

      for (const attRow of storedAttachments) {
        db.insert(mailAttachments).values(attRow).run();
      }

      // Create independent per-mailbox deliveries (deduplicated per messageId+mailboxId)
      const seenMailboxes = new Set<string>();
      const deliveryTargets = input.deliveries && input.deliveries.length > 0
        ? input.deliveries
        : [{
            mailboxId: 'mailbox_unassigned',
            originalRecipient: input.smtpEnvelopeTo[0] || input.toAddresses[0] || 'unassigned@hostqubix.test',
            resolvedRecipient: 'unassigned@hostqubix.test',
            routingReason: 'capture_all' as const,
          }];

      for (const target of deliveryTargets) {
        if (seenMailboxes.has(target.mailboxId)) continue;
        seenMailboxes.add(target.mailboxId);
        db.insert(mailDeliveries)
          .values({
            id: `del_${crypto.randomUUID().slice(0, 14)}`,
            messageId: input.messageId,
            mailboxId: target.mailboxId,
            originalRecipient: target.originalRecipient,
            resolvedRecipient: target.resolvedRecipient,
            aliasId: target.aliasId ?? null,
            routingReason: target.routingReason,
            isRead: false,
            isStarred: false,
            isArchived: false,
            isTrashed: false,
            tagsJson: '[]',
            deliveredAt: now,
            updatedAt: now,
          })
          .onConflictDoNothing()
          .run();
        db.update(mailMailboxes)
          .set({ lastReceivedAt: now, updatedAt: now })
          .where(eq(mailMailboxes.id, target.mailboxId))
          .run();
      }
    })();

    const firstTarget = input.deliveries?.[0];
    recordMailEvent({
      eventType: 'received',
      messageId: input.messageId,
      mailboxId: firstTarget?.mailboxId ?? 'mailbox_unassigned',
      domainId: firstTarget?.domainId ?? null,
      sessionId: input.sessionId ?? null,
      summary: `Captured email "${input.subject || '(no subject)'}" from ${input.fromAddress || input.smtpEnvelopeFrom || 'unknown'} (${input.sizeBytes} B, ${input.deliveries?.length ?? 1} delivery(ies))`,
      metadata: { attachmentCount: storedAttachments.length, projectId: input.projectId },
    });

    const row = db.select().from(mailMessages).where(eq(mailMessages.id, input.messageId)).get()!;
    return toSummary(row);
  } catch (err) {
    // Clean up files created for this failed persistence attempt only
    try {
      fs.rmSync(rawDest, { force: true });
      fs.rmSync(messageAttDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
    throw err;
  }
}

export interface ListMailOptions {
  search?: string;
  from?: string;
  to?: string;
  subject?: string;
  tag?: string;
  projectId?: string;
  unreadOnly?: boolean;
  starredOnly?: boolean;
  dateFrom?: string;
  dateTo?: string;
  sort?: 'asc' | 'desc';
  limit?: number;
  offset?: number;
}

export function listMailMessages(options: ListMailOptions = {}): {
  messages: MailMessageSummary[];
  total: number;
  unreadCount: number;
} {
  const { db } = ensureDatabaseReady();
  const filters = [];

  if (options.search && options.search.trim()) {
    const q = `%${options.search.trim()}%`;
    filters.push(
      or(
        like(mailMessages.subject, q),
        like(mailMessages.fromHeader, q),
        like(mailMessages.toHeader, q),
        like(mailMessages.snippet, q),
        like(mailMessages.smtpEnvelopeToJson, q),
      ),
    );
  }
  if (options.from && options.from.trim()) {
    const q = `%${options.from.trim()}%`;
    filters.push(or(like(mailMessages.fromHeader, q), like(mailMessages.smtpEnvelopeFrom, q)));
  }
  if (options.to && options.to.trim()) {
    const q = `%${options.to.trim()}%`;
    filters.push(or(like(mailMessages.toHeader, q), like(mailMessages.smtpEnvelopeToJson, q)));
  }
  if (options.subject && options.subject.trim()) {
    filters.push(like(mailMessages.subject, `%${options.subject.trim()}%`));
  }
  if (options.tag && options.tag.trim()) {
    filters.push(like(mailMessages.tagsJson, `%"${options.tag.trim().replace(/"/g, '')}"%`));
  }
  if (options.projectId && options.projectId !== 'all') {
    filters.push(eq(mailMessages.projectId, options.projectId));
  }
  if (options.unreadOnly) {
    filters.push(eq(mailMessages.isRead, false));
  }
  if (options.starredOnly) {
    filters.push(eq(mailMessages.isStarred, true));
  }
  if (options.dateFrom) {
    filters.push(gte(mailMessages.receivedAt, options.dateFrom));
  }
  if (options.dateTo) {
    filters.push(lte(mailMessages.receivedAt, options.dateTo));
  }

  const whereClause = filters.length > 0 ? and(...filters) : undefined;
  const limit = Math.max(1, Math.min(options.limit ?? 50, 200));
  const offset = Math.max(0, options.offset ?? 0);
  const orderFn = options.sort === 'asc' ? asc : desc;

  const allMatching = db
    .select({ id: mailMessages.id })
    .from(mailMessages)
    .where(whereClause)
    .all();

  const rows = db
    .select()
    .from(mailMessages)
    .where(whereClause)
    .orderBy(orderFn(mailMessages.receivedAt), orderFn(mailMessages.id))
    .limit(limit)
    .offset(offset)
    .all();

  const unreadCount = db
    .select({ id: mailMessages.id })
    .from(mailMessages)
    .where(eq(mailMessages.isRead, false))
    .all().length;

  return {
    messages: rows.map(toSummary),
    total: allMatching.length,
    unreadCount,
  };
}

export function getMailMessageDetail(
  id: string,
  options: { allowRemoteImages?: boolean } = {},
): MailMessageDetail | null {
  const { db } = ensureDatabaseReady();
  const row = db.select().from(mailMessages).where(eq(mailMessages.id, id)).get();
  if (!row) return null;

  const attRows = db.select().from(mailAttachments).where(eq(mailAttachments.messageId, id)).all();
  const attachments = attRows.map(toAttachmentInfo);
  const sanitizedHtml = row.htmlBody
    ? sanitizeEmailHtml(row.htmlBody, {
        allowRemoteImages: options.allowRemoteImages,
        attachments,
      })
    : null;

  return {
    ...toSummary(row),
    ccHeader: row.ccHeader,
    bccHeader: row.bccHeader,
    replyToHeader: row.replyToHeader,
    messageIdHeader: row.messageIdHeader,
    dateHeader: row.dateHeader,
    htmlBody: row.htmlBody,
    sanitizedHtml,
    textBody: row.textBody,
    headers: safeParseJson<Record<string, string | string[]>>(row.headersJson, {}),
    mimeStructure: safeParseJson<MailMimeNode[]>(row.mimeStructureJson, []),
    analysis: safeParseJson<MailAnalysisResult>(row.analysisJson, {
      score: 100,
      hasHtml: Boolean(row.htmlBody),
      hasText: Boolean(row.textBody),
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
    sessionMeta: safeParseJson<Record<string, unknown>>(row.sessionMetaJson, {}),
    attachments,
    rawUrl: `/api/mail/messages/${encodeURIComponent(row.id)}/raw`,
  };
}

export function getMailRawFilePath(id: string): { filePath: string; filename: string } | null {
  const { db } = ensureDatabaseReady();
  const row = db.select().from(mailMessages).where(eq(mailMessages.id, id)).get();
  if (!row || !row.rawStoragePath) return null;
  const fullPath = resolveSafeChildPath(getAppPaths().mailRawDir, row.rawStoragePath);
  if (!fs.existsSync(fullPath)) return null;
  return { filePath: fullPath, filename: `${sanitizeAttachmentFilename(row.subject || row.id, row.id)}.eml` };
}

export function getMailAttachmentFile(attachmentId: string): {
  info: MailAttachmentInfo;
  filePath: string;
} | null {
  const { db } = ensureDatabaseReady();
  const row = db.select().from(mailAttachments).where(eq(mailAttachments.id, attachmentId)).get();
  if (!row) return null;
  const fullPath = resolveSafeChildPath(getAppPaths().mailAttachmentsDir, row.storagePath);
  if (!fs.existsSync(fullPath)) return null;
  return { info: toAttachmentInfo(row), filePath: fullPath };
}

export function updateMailMessage(
  id: string,
  patch: {
    isRead?: boolean;
    isStarred?: boolean;
    tags?: string[];
    projectId?: string | null;
  },
): MailMessageSummary | null {
  const { db } = ensureDatabaseReady();
  const existing = db.select().from(mailMessages).where(eq(mailMessages.id, id)).get();
  if (!existing) return null;

  const updates: Partial<typeof mailMessages.$inferInsert> = {
    updatedAt: new Date().toISOString(),
  };
  if (patch.isRead !== undefined) updates.isRead = patch.isRead;
  if (patch.isStarred !== undefined) updates.isStarred = patch.isStarred;
  if (patch.tags !== undefined) {
    const clean = Array.from(
      new Set(patch.tags.map((t) => t.trim().toLowerCase()).filter(Boolean).slice(0, 20)),
    );
    updates.tagsJson = JSON.stringify(clean);
  }
  if (patch.projectId !== undefined) updates.projectId = patch.projectId;

  db.update(mailMessages).set(updates).where(eq(mailMessages.id, id)).run();
  const updated = db.select().from(mailMessages).where(eq(mailMessages.id, id)).get()!;
  return toSummary(updated);
}

function removeMessageFiles(messageId: string, rawStoragePath: string | null): void {
  const paths = getAppPaths();
  if (rawStoragePath) {
    try {
      const rawPath = resolveSafeChildPath(paths.mailRawDir, rawStoragePath);
      if (fs.existsSync(rawPath)) fs.rmSync(rawPath, { force: true });
    } catch {
      // ignore invalid path on cleanup
    }
  }
  try {
    const attDir = resolveSafeChildPath(paths.mailAttachmentsDir, messageId);
    if (fs.existsSync(attDir)) fs.rmSync(attDir, { recursive: true, force: true });
  } catch {
    // ignore
  }
}

export function deleteMailMessage(id: string): boolean {
  const { db } = ensureDatabaseReady();
  const existing = db.select().from(mailMessages).where(eq(mailMessages.id, id)).get();
  if (!existing) return false;
  db.delete(mailMessages).where(eq(mailMessages.id, id)).run();
  removeMessageFiles(existing.id, existing.rawStoragePath);
  recordMailEvent({
    eventType: 'deleted',
    messageId: id,
    summary: `Deleted email "${existing.subject || '(no subject)'}"`,
  });
  return true;
}

export function bulkMailAction(params: {
  action: 'mark_read' | 'mark_unread' | 'star' | 'unstar' | 'delete' | 'add_tag' | 'remove_tag' | 'assign_project';
  ids: string[];
  tag?: string;
  projectId?: string | null;
}): { affected: number } {
  const { db } = ensureDatabaseReady();
  const uniqueIds = Array.from(new Set(params.ids));
  if (uniqueIds.length === 0) return { affected: 0 };

  if (params.action === 'delete') {
    const rows = db
      .select({ id: mailMessages.id, rawStoragePath: mailMessages.rawStoragePath })
      .from(mailMessages)
      .where(inArray(mailMessages.id, uniqueIds))
      .all();
    db.delete(mailMessages).where(inArray(mailMessages.id, uniqueIds)).run();
    for (const r of rows) removeMessageFiles(r.id, r.rawStoragePath);
    recordMailEvent({
      eventType: 'deleted',
      summary: `Bulk deleted ${rows.length} email(s)`,
    });
    return { affected: rows.length };
  }

  const now = new Date().toISOString();
  if (params.action === 'mark_read' || params.action === 'mark_unread') {
    const res = db
      .update(mailMessages)
      .set({ isRead: params.action === 'mark_read', updatedAt: now })
      .where(inArray(mailMessages.id, uniqueIds))
      .run();
    return { affected: res.changes };
  }
  if (params.action === 'star' || params.action === 'unstar') {
    const res = db
      .update(mailMessages)
      .set({ isStarred: params.action === 'star', updatedAt: now })
      .where(inArray(mailMessages.id, uniqueIds))
      .run();
    return { affected: res.changes };
  }
  if (params.action === 'assign_project') {
    const res = db
      .update(mailMessages)
      .set({ projectId: params.projectId ?? null, updatedAt: now })
      .where(inArray(mailMessages.id, uniqueIds))
      .run();
    return { affected: res.changes };
  }

  // add_tag / remove_tag
  const cleanTag = (params.tag || '').trim().toLowerCase();
  if (!cleanTag) return { affected: 0 };
  const rows = db
    .select({ id: mailMessages.id, tagsJson: mailMessages.tagsJson })
    .from(mailMessages)
    .where(inArray(mailMessages.id, uniqueIds))
    .all();
  let affected = 0;
  for (const row of rows) {
    const tags = safeParseJson<string[]>(row.tagsJson, []);
    const set = new Set(tags);
    if (params.action === 'add_tag') set.add(cleanTag);
    else set.delete(cleanTag);
    db.update(mailMessages)
      .set({ tagsJson: JSON.stringify(Array.from(set).slice(0, 20)), updatedAt: now })
      .where(eq(mailMessages.id, row.id))
      .run();
    affected++;
  }
  return { affected };
}

export function clearAllMailMessages(): { deleted: number } {
  const { db } = ensureDatabaseReady();
  const rows = db
    .select({ id: mailMessages.id, rawStoragePath: mailMessages.rawStoragePath })
    .from(mailMessages)
    .all();
  db.delete(mailMessages).run();
  for (const r of rows) removeMessageFiles(r.id, r.rawStoragePath);
  recordMailEvent({
    eventType: 'cleared',
    summary: `Cleared all ${rows.length} captured email(s)`,
  });
  return { deleted: rows.length };
}

export function getMailStats(): MailStats {
  const { db, sqlite } = ensureDatabaseReady();
  const paths = getAppPaths();

  const totalRow = sqlite.prepare('SELECT COUNT(*) as cnt FROM mail_messages').get() as { cnt: number };
  const unreadRow = sqlite.prepare('SELECT COUNT(*) as cnt FROM mail_messages WHERE is_read = 0').get() as { cnt: number };
  const starredRow = sqlite.prepare('SELECT COUNT(*) as cnt FROM mail_messages WHERE is_starred = 1').get() as { cnt: number };
  const attRow = sqlite.prepare('SELECT COUNT(*) as cnt FROM mail_attachments').get() as { cnt: number };
  const todayIso = `${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`;
  const todayRow = sqlite.prepare('SELECT COUNT(*) as cnt FROM mail_messages WHERE received_at >= ?').get(todayIso) as { cnt: number };
  const errRow = sqlite.prepare("SELECT COUNT(*) as cnt FROM mail_events WHERE severity = 'error' AND created_at >= ?").get(todayIso) as { cnt: number };

  const tagCounts = new Map<string, number>();
  const tagRows = db.select({ tagsJson: mailMessages.tagsJson }).from(mailMessages).all();
  for (const r of tagRows) {
    for (const tag of safeParseJson<string[]>(r.tagsJson, [])) {
      tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
    }
  }

  const rawStorageBytes = getDirectorySizeBytes(paths.mailRawDir);
  const attachmentsStorageBytes = getDirectorySizeBytes(paths.mailAttachmentsDir);

  return {
    totalMessages: totalRow.cnt,
    unreadCount: unreadRow.cnt,
    starredCount: starredRow.cnt,
    receivedToday: todayRow.cnt,
    totalAttachments: attRow.cnt,
    rawStorageBytes,
    attachmentsStorageBytes,
    storageBytes: rawStorageBytes + attachmentsStorageBytes,
    tags: Array.from(tagCounts.entries())
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag)),
    recentErrors: errRow.cnt,
  };
}

export function cleanupOrphanMailFiles(): { removedRaw: number; removedAttDirs: number; removedSpool: number } {
  const { db } = ensureDatabaseReady();
  const paths = getAppPaths();
  const knownIds = new Set(db.select({ id: mailMessages.id }).from(mailMessages).all().map((r) => r.id));

  let removedRaw = 0;
  if (fs.existsSync(paths.mailRawDir)) {
    for (const file of fs.readdirSync(paths.mailRawDir)) {
      const id = file.replace(/\.eml$/, '');
      if (!knownIds.has(id)) {
        fs.rmSync(path.join(paths.mailRawDir, file), { force: true });
        removedRaw++;
      }
    }
  }

  let removedAttDirs = 0;
  if (fs.existsSync(paths.mailAttachmentsDir)) {
    for (const dir of fs.readdirSync(paths.mailAttachmentsDir)) {
      if (!knownIds.has(dir)) {
        fs.rmSync(path.join(paths.mailAttachmentsDir, dir), { recursive: true, force: true });
        removedAttDirs++;
      }
    }
  }

  let removedSpool = 0;
  if (fs.existsSync(paths.mailSpoolDir)) {
    const staleBefore = Date.now() - 3_600_000;
    for (const file of fs.readdirSync(paths.mailSpoolDir)) {
      const full = path.join(paths.mailSpoolDir, file);
      try {
        if (fs.statSync(full).mtimeMs < staleBefore) {
          fs.rmSync(full, { force: true });
          removedSpool++;
        }
      } catch {
        // ignore
      }
    }
  }

  return { removedRaw, removedAttDirs, removedSpool };
}

export function runMailRetentionCleanup(): {
  deletedExpired: number;
  deletedOverLimit: number;
  deletedOverStorage: number;
  orphans: ReturnType<typeof cleanupOrphanMailFiles>;
} {
  const { db } = ensureDatabaseReady();
  const settings = getMailSettings();

  // 1. Delete messages older than retentionDays
  const cutoff = new Date(Date.now() - settings.retentionDays * 86_400_000).toISOString();
  const expired = db
    .select({ id: mailMessages.id, rawStoragePath: mailMessages.rawStoragePath })
    .from(mailMessages)
    .where(lte(mailMessages.receivedAt, cutoff))
    .all();
  if (expired.length > 0) {
    db.delete(mailMessages)
      .where(inArray(mailMessages.id, expired.map((r) => r.id)))
      .run();
    for (const r of expired) removeMessageFiles(r.id, r.rawStoragePath);
  }

  // 2. Enforce maxMessages (keep newest)
  let deletedOverLimit = 0;
  const remaining = db
    .select({ id: mailMessages.id, rawStoragePath: mailMessages.rawStoragePath, sizeBytes: mailMessages.sizeBytes })
    .from(mailMessages)
    .orderBy(desc(mailMessages.receivedAt), desc(mailMessages.id))
    .all();
  if (remaining.length > settings.maxMessages) {
    const excess = remaining.slice(settings.maxMessages);
    db.delete(mailMessages)
      .where(inArray(mailMessages.id, excess.map((r) => r.id)))
      .run();
    for (const r of excess) removeMessageFiles(r.id, r.rawStoragePath);
    deletedOverLimit = excess.length;
  }

  // 3. Enforce maxStorageMb
  let deletedOverStorage = 0;
  const maxBytes = settings.maxStorageMb * 1024 * 1024;
  const stillHere = remaining.slice(0, settings.maxMessages);
  let runningBytes = stillHere.reduce((sum, r) => sum + r.sizeBytes, 0);
  const toDrop: typeof stillHere = [];
  for (let i = stillHere.length - 1; i >= 0 && runningBytes > maxBytes; i--) {
    const row = stillHere[i]!;
    toDrop.push(row);
    runningBytes -= row.sizeBytes;
  }
  if (toDrop.length > 0) {
    db.delete(mailMessages)
      .where(inArray(mailMessages.id, toDrop.map((r) => r.id)))
      .run();
    for (const r of toDrop) removeMessageFiles(r.id, r.rawStoragePath);
    deletedOverStorage = toDrop.length;
  }

  const orphans = cleanupOrphanMailFiles();
  return { deletedExpired: expired.length, deletedOverLimit, deletedOverStorage, orphans };
}
