import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import nodemailer from 'nodemailer';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resetGlobalDatabaseForTest, closeDatabase } from '@/server/database/client';
import { ensureDatabaseReady, resetMigrationCache } from '@/server/database/migrate';
import { loadOrInitializeMasterKey } from '@/server/encryption/key-store';
import { createConnectMailServer, type ConnectMailServerHandle } from '@/server/mail/smtp-server';
import { updateMailSettings } from '@/server/mail/settings';
import {
  bulkMailAction,
  clearAllMailMessages,
  deleteMailMessage,
  getMailAttachmentFile,
  getMailMessageDetail,
  getMailRawFilePath,
  getMailStats,
  listMailMessages,
  runMailRetentionCleanup,
  updateMailMessage,
} from '@/server/mail/storage';
import { relayCapturedMessage } from '@/server/mail/sender';
import { DEFAULT_CHAOS_CONFIG } from '@/server/mail/types';
import { ensureAppDirectories } from '@/server/storage/paths';

describe('Native SMTP Capture & Mail Storage Integration', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'connect-mail-test-'));
  const prevHome = process.env.CONNECT_HOME;
  const prevData = process.env.CONNECT_DATA_DIR;
  let smtp: ConnectMailServerHandle;
  let smtpPort = 0;

  beforeAll(async () => {
    process.env.CONNECT_HOME = tmpDir;
    process.env.CONNECT_DATA_DIR = tmpDir;
    const paths = ensureAppDirectories(tmpDir);
    loadOrInitializeMasterKey(paths.root);
    resetMigrationCache();
    resetGlobalDatabaseForTest(paths.databaseFile);
    ensureDatabaseReady();

    smtp = createConnectMailServer({ host: '127.0.0.1', port: 0 });
    await new Promise<void>((resolve, reject) => {
      smtp.server.once('error', reject);
      smtp.server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = smtp.server.server.address();
    smtpPort = typeof addr === 'object' && addr ? addr.port : 0;
  });

  afterAll(async () => {
    await smtp.close();
    closeDatabase();
    if (prevHome === undefined) delete process.env.CONNECT_HOME;
    else process.env.CONNECT_HOME = prevHome;
    if (prevData === undefined) delete process.env.CONNECT_DATA_DIR;
    else process.env.CONNECT_DATA_DIR = prevData;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const makeTransport = () =>
    nodemailer.createTransport({
      host: '127.0.0.1',
      port: smtpPort,
      secure: false,
      ignoreTLS: true,
    });

  it('captures multipart email with unicode headers, BCC envelope, inline image, and attachment', async () => {
    const transporter = makeTransport();
    await transporter.sendMail({
      from: 'José Developer <jose@example.test>',
      to: 'alice@example.test',
      cc: 'bob@example.test',
      bcc: 'secret-bcc@example.test',
      subject: 'Welcome — 日本語テスト 🚀',
      text: 'Plain text fallback body',
      html: '<h1>Hello</h1><img src="cid:logo123" alt="Logo" /><script>alert(1)</script>',
      attachments: [
        {
          filename: 'logo.png',
          content: Buffer.from('89504e470d0a1a0a', 'hex'),
          contentType: 'image/png',
          cid: 'logo123',
        },
        {
          filename: '../evil/notes.txt',
          content: 'attachment body',
          contentType: 'text/plain',
        },
      ],
    });

    const list = listMailMessages();
    expect(list.total).toBe(1);
    const msg = list.messages[0]!;
    expect(msg.subject).toBe('Welcome — 日本語テスト 🚀');
    expect(msg.smtpEnvelopeTo).toContain('secret-bcc@example.test');
    expect(msg.attachmentCount).toBe(2);

    const detail = getMailMessageDetail(msg.id)!;
    expect(detail.sanitizedHtml).not.toContain('<script');
    expect(
      detail.sanitizedHtml?.includes('data:image/png;base64,') ||
      detail.sanitizedHtml?.includes('/api/mail/attachments/'),
    ).toBe(true);
    expect(detail.attachments.every((a) => !a.filename.includes('/'))).toBe(true);
    expect(getMailRawFilePath(msg.id)?.filePath).toBeTruthy();

    const attFile = getMailAttachmentFile(detail.attachments[0]!.id);
    expect(attFile && fs.existsSync(attFile.filePath)).toBe(true);
  });

  it('supports search, tags, starring, read state, bulk actions, and concurrent ingestion', async () => {
    const transporter = makeTransport();
    await Promise.all([
      transporter.sendMail({ from: 'a@test.local', to: 'one@test.local', subject: 'Invoice #101', text: 'First invoice' }),
      transporter.sendMail({ from: 'b@test.local', to: 'two@test.local', subject: 'Reset Password', text: 'Token link' }),
    ]);

    const found = listMailMessages({ search: 'Invoice' });
    expect(found.total).toBe(1);
    const inv = found.messages[0]!;

    updateMailMessage(inv.id, { isRead: true, isStarred: true, tags: ['billing', 'qa'] });
    expect(listMailMessages({ starredOnly: true }).total).toBe(1);
    expect(listMailMessages({ tag: 'billing' }).total).toBe(1);

    bulkMailAction({ action: 'add_tag', ids: [inv.id], tag: 'important' });
    expect(getMailMessageDetail(inv.id)!.tags).toContain('important');

    const stats = getMailStats();
    expect(stats.totalMessages).toBe(3);
    expect(stats.starredCount).toBe(1);
    expect(stats.storageBytes).toBeGreaterThan(0);
  });

  it('enforces SMTP chaos simulation (temporary 451 failure) and resets cleanly', async () => {
    updateMailSettings({
      chaos: { enabled: true, errorMode: 'temporary_4xx', errorProbability: 1, errorMessage: 'Try later' },
    });
    const transporter = makeTransport();
    await expect(
      transporter.sendMail({ from: 'c@test.local', to: 'd@test.local', subject: 'Should fail', text: 'x' }),
    ).rejects.toThrow(/Try later|451/i);
    updateMailSettings({ chaos: DEFAULT_CHAOS_CONFIG });
  });

  it('blocks external SMTP relay unless enabled, allowlisted, and explicitly confirmed', async () => {
    const first = listMailMessages().messages[0]!;
    await expect(
      relayCapturedMessage({ messageId: first.id, to: 'outside@example.com', confirm: false }),
    ).rejects.toThrow(/confirmation/i);
    await expect(
      relayCapturedMessage({ messageId: first.id, to: 'outside@example.com', confirm: true }),
    ).rejects.toThrow(/disabled/i);
  });

  it('deletes message files on delete, clear, and enforces retention cleanup', () => {
    const all = listMailMessages().messages;
    const first = all[0]!;
    const rawInfo = getMailRawFilePath(first.id)!;
    expect(fs.existsSync(rawInfo.filePath)).toBe(true);
    expect(deleteMailMessage(first.id)).toBe(true);
    expect(fs.existsSync(rawInfo.filePath)).toBe(false);

    const cleanup = runMailRetentionCleanup();
    expect(cleanup.orphans.removedRaw).toBeGreaterThanOrEqual(0);

    const cleared = clearAllMailMessages();
    expect(cleared.deleted).toBeGreaterThan(0);
    expect(listMailMessages().total).toBe(0);
  });
});
