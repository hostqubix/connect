import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeDatabase, resetGlobalDatabaseForTest } from '@/server/database/client';
import { ensureDatabaseReady, resetMigrationCache } from '@/server/database/migrate';
import { loadOrInitializeMasterKey } from '@/server/encryption/key-store';
import { createMailAlias, createMailDomain, createMailbox, listMailAliases, listMailDomains, listMailboxes } from '@/server/mail/routing';
import { persistCapturedEmail } from '@/server/mail/storage';
import { executeClearCategories, getClearCategoriesOverview } from '@/server/storage/clear';
import { ensureAppDirectories } from '@/server/storage/paths';

describe('connect clear — safe logs & received data cleanup', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'connect-clear-test-'));
  const prevHome = process.env.CONNECT_HOME;
  const prevData = process.env.CONNECT_DATA_DIR;

  beforeAll(() => {
    process.env.CONNECT_HOME = tmpDir;
    process.env.CONNECT_DATA_DIR = tmpDir;
    const paths = ensureAppDirectories(tmpDir);
    loadOrInitializeMasterKey(paths.root);
    resetMigrationCache();
    resetGlobalDatabaseForTest(paths.databaseFile);
    ensureDatabaseReady();

    // Seed log file, cache file, and a dummy credential file that MUST survive
    fs.writeFileSync(path.join(paths.logsDir, 'web.log'), 'sample log line\n');
    fs.writeFileSync(path.join(paths.cacheDir, 'temp.bin'), 'cache bytes');
    fs.writeFileSync(path.join(paths.credentialsDir, 'master.key'), 'protected-key-bytes');

    // Seed domain, mailbox, alias, and captured email
    const dom = createMailDomain({ name: 'keepme.test' });
    const mb = createMailbox({ displayName: 'Keep Inbox', username: 'support', domainId: dom.id });
    createMailAlias({ domainId: dom.id, username: 'help', targetMailboxId: mb.id });

    const spool = path.join(paths.mailSpoolDir, 'sample.eml.part');
    fs.writeFileSync(spool, 'Subject: Clear Me\r\n\r\nHello');
    persistCapturedEmail({
      messageId: 'msg-clear-test-1',
      projectId: null,
      smtpEnvelopeFrom: 'a@ext.test',
      smtpEnvelopeTo: ['support@keepme.test'],
      fromHeader: 'a@ext.test',
      fromAddress: 'a@ext.test',
      fromName: 'A',
      toHeader: 'support@keepme.test',
      toAddresses: ['support@keepme.test'],
      ccHeader: '',
      bccHeader: '',
      replyToHeader: '',
      subject: 'Clear Me',
      messageIdHeader: '<1@ext.test>',
      dateHeader: new Date().toISOString(),
      htmlBody: '<p>Hi</p>',
      textBody: 'Hi',
      headers: {},
      mimeStructure: [],
      rawFileSourcePath: spool,
      sizeBytes: 25,
      sessionMeta: {},
      attachments: [],
      deliveries: [{
        mailboxId: mb.id,
        domainId: dom.id,
        originalRecipient: 'support@keepme.test',
        resolvedRecipient: 'support@keepme.test',
        routingReason: 'mailbox',
      }],
    });
  });

  afterAll(() => {
    closeDatabase();
    if (prevHome === undefined) delete process.env.CONNECT_HOME;
    else process.env.CONNECT_HOME = prevHome;
    if (prevData === undefined) delete process.env.CONNECT_DATA_DIR;
    else process.env.CONNECT_DATA_DIR = prevData;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('reports live item counts & sizes and mutates nothing on dry-run', () => {
    const overview = getClearCategoriesOverview(tmpDir);
    expect(overview.find((c) => c.id === 'logs')?.itemCount).toBeGreaterThanOrEqual(1);
    expect(overview.find((c) => c.id === 'mail')?.itemCount).toBeGreaterThanOrEqual(2);
    expect(overview.find((c) => c.id === 'cache')?.itemCount).toBe(1);

    const dry = executeClearCategories(['logs', 'mail', 'cache'], { dryRun: true, customDataDir: tmpDir });
    expect(dry.dryRun).toBe(true);
    expect(fs.statSync(path.join(tmpDir, 'logs', 'web.log')).size).toBeGreaterThan(0);
    expect(listMailboxes().find((m) => m.address === 'support@keepme.test')?.totalMessages).toBe(1);
  });

  it('clears logs, captured emails, and cache while preserving credentials, master key, domains, mailboxes & aliases', () => {
    const keyPath = path.join(tmpDir, 'credentials', 'master.key');
    expect(fs.existsSync(keyPath)).toBe(true);
    const keyBefore = fs.readFileSync(keyPath);

    const res = executeClearCategories(['logs', 'mail', 'cache'], { customDataDir: tmpDir });
    expect(res.dryRun).toBe(false);

    // Log file truncated in place (still exists so live writers stay attached)
    expect(fs.existsSync(path.join(tmpDir, 'logs', 'web.log'))).toBe(true);
    expect(fs.statSync(path.join(tmpDir, 'logs', 'web.log')).size).toBe(0);

    // Cache dir emptied
    expect(fs.readdirSync(path.join(tmpDir, 'cache')).length).toBe(0);

    // Captured emails cleared
    expect(listMailboxes().find((m) => m.address === 'support@keepme.test')?.totalMessages).toBe(0);

    // Credentials, master key, domains, mailboxes & aliases strictly preserved!
    expect(fs.readFileSync(keyPath).equals(keyBefore)).toBe(true);
    expect(listMailDomains().some((d) => d.name === 'keepme.test')).toBe(true);
    expect(listMailboxes().some((m) => m.address === 'support@keepme.test')).toBe(true);
    expect(listMailAliases().some((a) => a.address === 'help@keepme.test')).toBe(true);
  });
});
