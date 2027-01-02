import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import nodemailer from 'nodemailer';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeDatabase, resetGlobalDatabaseForTest } from '@/server/database/client';
import { ensureDatabaseReady, resetMigrationCache } from '@/server/database/migrate';
import { loadOrInitializeMasterKey } from '@/server/encryption/key-store';
import {
  bulkMailDeliveries,
  deleteMailDeliveryPermanently,
  getMailDeliveryDetail,
  getMailOverview,
  listMailDeliveries,
  updateMailDelivery,
} from '@/server/mail/deliveries';
import {
  createMailAlias,
  createMailDomain,
  createMailbox,
  deleteMailDomain,
  listMailDomains,
  listMailboxes,
  updateMailDomain,
  UNASSIGNED_MAILBOX_ID,
} from '@/server/mail/routing';
import { createConnectMailServer, type ConnectMailServerHandle } from '@/server/mail/smtp-server';
import { getMailRawFilePath } from '@/server/mail/storage';
import { ensureAppDirectories } from '@/server/storage/paths';

describe('Email V2 Multi-Mailbox Routing & Independent Deliveries', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'connect-mail-v2-'));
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
    nodemailer.createTransport({ host: '127.0.0.1', port: smtpPort, secure: false, ignoreTLS: true });

  it('creates domains, mailboxes, and aliases and rejects duplicates', () => {
    const dom = createMailDomain({ name: 'acme.test' });
    expect(() => createMailDomain({ name: 'acme.test' })).toThrow(/already exists/i);

    const support = createMailbox({ displayName: 'Support', username: 'support', domainId: dom.id });
    const billing = createMailbox({ displayName: 'Billing', username: 'billing', domainId: dom.id });
    expect(support.address).toBe('support@acme.test');
    expect(() => createMailbox({ displayName: 'Dup', username: 'support', domainId: dom.id })).toThrow(/already exists/i);

    const alias = createMailAlias({ domainId: dom.id, username: 'help', targetMailboxId: support.id });
    expect(alias.address).toBe('help@acme.test');
    expect(() => createMailAlias({ domainId: dom.id, username: 'support', targetMailboxId: billing.id })).toThrow(/already a mailbox/i);

    // Deleting domain with mailboxes is blocked safely
    expect(deleteMailDomain(dom.id).ok).toBe(false);
    expect(listMailDomains().some((d) => d.name === 'acme.test')).toBe(true);
  });

  it('routes multi-recipient emails independently and retains shared raw file until last delivery is deleted', async () => {
    const transporter = makeTransport();
    await transporter.sendMail({
      from: 'ops@acme.test',
      to: ['support@acme.test', 'billing@acme.test'],
      subject: 'Shared Invoice #999',
      text: 'Delivered to both mailboxes',
    });

    const mbs = listMailboxes();
    const support = mbs.find((m) => m.address === 'support@acme.test')!;
    const billing = mbs.find((m) => m.address === 'billing@acme.test')!;

    const supList = listMailDeliveries({ mailboxId: support.id });
    const billList = listMailDeliveries({ mailboxId: billing.id });
    expect(supList.total).toBe(1);
    expect(billList.total).toBe(1);

    const supDel = supList.deliveries[0]!;
    const billDel = billList.deliveries[0]!;
    expect(supDel.messageId).toBe(billDel.messageId);

    // Read/star/archive in Support must NOT affect Billing!
    updateMailDelivery(supDel.deliveryId, { isRead: true, isStarred: true, isArchived: true });
    const billDetail = getMailDeliveryDetail(billDel.deliveryId)!;
    expect(billDetail.isRead).toBe(false);
    expect(billDetail.isStarred).toBe(false);
    expect(billDetail.isArchived).toBe(false);

    // Deleting Support delivery MUST preserve shared raw .eml for Billing
    const rawInfo = getMailRawFilePath(supDel.messageId)!;
    expect(fs.existsSync(rawInfo.filePath)).toBe(true);
    const del1 = deleteMailDeliveryPermanently(supDel.deliveryId);
    expect(del1.deleted).toBe(true);
    expect(del1.sharedRemoved).toBe(false);
    expect(fs.existsSync(rawInfo.filePath)).toBe(true);

    // Deleting the LAST delivery (Billing) MUST clean up the shared raw .eml
    const del2 = deleteMailDeliveryPermanently(billDel.deliveryId);
    expect(del2.deleted).toBe(true);
    expect(del2.sharedRemoved).toBe(true);
    expect(fs.existsSync(rawInfo.filePath)).toBe(false);
  });

  it('routes aliases, supports catch-all, capture-all, and strict 550 rejection', async () => {
    const transporter = makeTransport();
    const dom = listMailDomains().find((d) => d.name === 'acme.test')!;
    const support = listMailboxes().find((m) => m.address === 'support@acme.test')!;

    // Alias routing: help@acme.test -> support@acme.test
    await transporter.sendMail({ from: 'user@ext.test', to: 'help@acme.test', subject: 'Via Alias', text: 'Hi' });
    const aliasList = listMailDeliveries({ mailboxId: support.id });
    expect(aliasList.deliveries[0]?.routingReason).toBe('alias');
    expect(aliasList.deliveries[0]?.originalRecipient).toBe('help@acme.test');

    // Catch-all mode
    updateMailDomain(dom.id, { unknownRecipientPolicy: 'catch_all', catchAllMailboxId: support.id });
    await transporter.sendMail({ from: 'user@ext.test', to: 'random@acme.test', subject: 'CatchAll Test', text: 'Hi' });
    expect(listMailDeliveries({ mailboxId: support.id }).deliveries.some((d) => d.routingReason === 'catch_all')).toBe(true);

    // Strict mode rejects unknown recipients with 550 5.1.1
    updateMailDomain(dom.id, { unknownRecipientPolicy: 'strict' });
    await expect(
      transporter.sendMail({ from: 'user@ext.test', to: 'nobody@acme.test', subject: 'Strict Reject', text: 'Hi' }),
    ).rejects.toThrow(/550|Unknown recipient/i);

    // Default domain capture-all delivers into built-in Unassigned mailbox
    await transporter.sendMail({ from: 'user@ext.test', to: 'anything@hostqubix.test', subject: 'Unassigned Capture', text: 'Hi' });
    expect(listMailDeliveries({ mailboxId: UNASSIGNED_MAILBOX_ID }).total).toBeGreaterThanOrEqual(1);
  });

  it('supports trash, restore, bulk actions, and overview statistics', () => {
    const support = listMailboxes().find((m) => m.address === 'support@acme.test')!;
    const list = listMailDeliveries({ mailboxId: support.id, folder: 'inbox' });
    const id = list.deliveries[0]!.deliveryId;

    bulkMailDeliveries({ action: 'trash', ids: [id] });
    expect(listMailDeliveries({ mailboxId: support.id, folder: 'trash' }).total).toBe(1);
    bulkMailDeliveries({ action: 'restore', ids: [id] });
    expect(listMailDeliveries({ mailboxId: support.id, folder: 'trash' }).total).toBe(0);

    const overview = getMailOverview();
    expect(overview.counts.totalMailboxes).toBeGreaterThanOrEqual(3);
    expect(overview.counts.totalDomains).toBeGreaterThanOrEqual(2);
    expect(overview.counts.totalAliases).toBeGreaterThanOrEqual(1);
  });
});
