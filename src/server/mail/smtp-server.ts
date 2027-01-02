import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { SMTPServer, type SMTPServerOptions, type SMTPServerSession } from 'smtp-server';
import { simpleParser, type AddressObject, type HeaderValue } from 'mailparser';
import { ensureDatabaseReady } from '@/server/database/migrate';
import { mailSmtpSessions } from '@/server/database/schema';
import { ensureAppDirectories } from '@/server/storage/paths';
import { resolveSmtpRecipient, verifyMailboxSmtpAuth, type RecipientResolution } from './routing';
import { getMailAuthPassword, getMailSettings, matchProjectForMessage } from './settings';
import { persistCapturedEmail, recordMailEvent, runMailRetentionCleanup } from './storage';
import type { MailMimeNode, ResolvedMailSettings } from './types';

function formatAddressObject(addr: AddressObject | AddressObject[] | undefined): string {
  if (!addr) return '';
  const list = Array.isArray(addr) ? addr : [addr];
  return list.map((a) => a.text).filter(Boolean).join(', ');
}

function extractAddresses(addr: AddressObject | AddressObject[] | undefined): string[] {
  if (!addr) return [];
  const list = Array.isArray(addr) ? addr : [addr];
  const out: string[] = [];
  for (const group of list) {
    for (const item of group.value || []) {
      if (item.address) out.push(item.address.toLowerCase());
    }
  }
  return Array.from(new Set(out));
}

function headersMapToRecord(headers: Map<string, HeaderValue>): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  for (const [k, v] of headers.entries()) {
    if (v === undefined || v === null) continue;
    if (typeof v === 'string') out[k] = v;
    else if (v instanceof Date) out[k] = v.toISOString();
    else if (Array.isArray(v)) {
      out[k] = v.map((item) => (typeof item === 'string' ? item : JSON.stringify(item)));
    } else if (typeof v === 'object' && 'text' in v && typeof v.text === 'string') {
      out[k] = v.text;
    } else if (typeof v === 'object' && 'value' in v) {
      out[k] = String((v as { value: unknown }).value);
    } else {
      out[k] = JSON.stringify(v);
    }
  }
  return out;
}

function shouldTriggerChaosError(settings: ResolvedMailSettings): { code: number; message: string } | null {
  const chaos = settings.chaos;
  if (!chaos.enabled || chaos.errorMode === 'none') return null;
  if (Math.random() > chaos.errorProbability) return null;
  const code = chaos.errorMode === 'temporary_4xx' ? 451 : 550;
  return { code, message: chaos.errorMessage || 'Simulated SMTP failure' };
}

function createSmtpError(message: string, responseCode: number): Error & { responseCode: number } {
  const err = new Error(message) as Error & { responseCode: number };
  err.responseCode = responseCode;
  return err;
}

export interface ConnectMailServerHandle {
  server: SMTPServer;
  host: string;
  port: number;
  close: () => Promise<void>;
}

export function createConnectMailServer(overrides?: {
  host?: string;
  port?: number;
  allowRemote?: boolean;
  onMessage?: (id: string) => void;
}): ConnectMailServerHandle {
  const paths = ensureAppDirectories();
  const initialSettings = getMailSettings();

  const allowRemote = overrides?.allowRemote ?? initialSettings.allowRemote;
  let host = overrides?.host ?? initialSettings.host;
  if (!allowRemote && (host === '0.0.0.0' || host === '::')) {
    host = '127.0.0.1';
  }
  const port = overrides?.port ?? initialSettings.port;
  const maxSizeBytes = Math.max(1, initialSettings.maxSizeMb) * 1024 * 1024;

  const serverOpts: SMTPServerOptions = {
    name: initialSettings.hostname || 'connect-mail.local',
    banner: 'HostQubix Connect Local SMTP Capture Server',
    size: maxSizeBytes,
    maxClients: Math.max(1, initialSettings.maxConnections),
    socketTimeout: 60_000,
    closeTimeout: 10_000,
    hidePIPELINING: false,
    allowInsecureAuth: true, // Local testing; TLS optional
    disabledCommands: [],
  };

  // Track resolved RCPT TO recipients per SMTP session
  const sessionRecipients = new Map<string, RecipientResolution[]>();

  // Optional TLS / STARTTLS
  if (initialSettings.tlsMode === 'implicit' || initialSettings.tlsMode === 'starttls') {
    if (
      initialSettings.tlsCertPath &&
      initialSettings.tlsKeyPath &&
      fs.existsSync(initialSettings.tlsCertPath) &&
      fs.existsSync(initialSettings.tlsKeyPath)
    ) {
      serverOpts.secure = initialSettings.tlsMode === 'implicit';
      serverOpts.cert = fs.readFileSync(initialSettings.tlsCertPath);
      serverOpts.key = fs.readFileSync(initialSettings.tlsKeyPath);
    } else {
      serverOpts.disabledCommands = ['STARTTLS'];
      recordMailEvent({
        eventType: 'config',
        severity: 'warn',
        summary: `TLS mode "${initialSettings.tlsMode}" requested, but cert/key files were not found. Falling back to plain SMTP.`,
      });
    }
  } else {
    serverOpts.disabledCommands = ['STARTTLS'];
  }

  // Optional SMTP AUTH — NEVER logs submitted passwords
  if (initialSettings.authMode === 'none') {
    serverOpts.authOptional = true;
    serverOpts.disabledCommands = [...(serverOpts.disabledCommands || []), 'AUTH'];
  } else {
    serverOpts.authOptional = initialSettings.authMode === 'accept_any';
    serverOpts.onAuth = (auth, _session, callback) => {
      const live = getMailSettings();
      if (live.authMode === 'accept_any') {
        callback(null, { user: auth.username || 'local-test' });
        return;
      }
      const expectedUser = live.authUsername || '';
      const expectedPass = getMailAuthPassword() || '';
      if (!expectedUser || !expectedPass) {
        callback(createSmtpError('SMTP authentication is misconfigured.', 454));
        return;
      }
      const userMatch =
        auth.username &&
        auth.username.length === expectedUser.length &&
        crypto.timingSafeEqual(Buffer.from(auth.username), Buffer.from(expectedUser));
      const passMatch =
        auth.password &&
        auth.password.length === expectedPass.length &&
        crypto.timingSafeEqual(Buffer.from(auth.password), Buffer.from(expectedPass));
      if (userMatch && passMatch) {
        callback(null, { user: auth.username });
        return;
      }
      // Also accept valid mailbox-specific SMTP credentials
      if (auth.username && auth.password) {
        const mbAuth = verifyMailboxSmtpAuth(auth.username, auth.password);
        if (mbAuth) {
          callback(null, { user: mbAuth.address });
          return;
        }
      }
      recordMailEvent({
        eventType: 'error',
        severity: 'warn',
        summary: `Rejected SMTP AUTH attempt for user "${String(auth.username || '').slice(0, 64)}"`,
      });
      callback(createSmtpError('Invalid SMTP credentials.', 535));
    };
  }

  serverOpts.onConnect = (_session, callback) => {
    const live = getMailSettings();
    if (live.chaos.enabled && live.chaos.rejectConnections) {
      recordMailEvent({
        eventType: 'chaos',
        severity: 'info',
        summary: 'Rejected SMTP connection (chaos testing enabled)',
      });
      callback(createSmtpError('Connection rejected by chaos simulation', 421));
      return;
    }
    callback();
  };

  serverOpts.onRcptTo = (address, session, callback) => {
    const live = getMailSettings();
    if (session.envelope.rcptTo.length >= live.maxRecipients) {
      callback(createSmtpError(`Too many recipients (limit: ${live.maxRecipients})`, 452));
      return;
    }
    const resolution = resolveSmtpRecipient(address.address || '');
    if (!resolution.accepted) {
      recordMailEvent({
        eventType: 'routing',
        severity: 'warn',
        domainId: resolution.domainId ?? null,
        sessionId: session.id,
        summary: `Rejected SMTP RCPT TO "${address.address}": ${resolution.rejectMessage}`,
      });
      callback(createSmtpError(resolution.rejectMessage || '5.1.1 Unknown recipient', resolution.rejectCode || 550));
      return;
    }
    const list = sessionRecipients.get(session.id) ?? [];
    list.push(resolution);
    sessionRecipients.set(session.id, list);
    callback();
  };

  serverOpts.onClose = (session) => {
    sessionRecipients.delete(session.id);
  };

  serverOpts.onData = (stream, session: SMTPServerSession, callback) => {
    const live = getMailSettings();
    const msgId = crypto.randomUUID();
    const spoolPath = path.join(paths.mailSpoolDir, `${msgId}.eml.part`);
    const maxBytes = Math.max(1, live.maxSizeMb) * 1024 * 1024;
    let totalBytes = 0;
    let aborted = false;

    const cleanupSpool = () => {
      try {
        if (fs.existsSync(spoolPath)) fs.rmSync(spoolPath, { force: true });
      } catch {
        // ignore
      }
    };

    const outStream = fs.createWriteStream(spoolPath, { mode: 0o600 });

    const finishWithError = (err: Error & { responseCode?: number }) => {
      if (aborted) return;
      aborted = true;
      outStream.destroy();
      cleanupSpool();
      callback(err);
    };

    stream.on('data', (chunk: Buffer) => {
      if (aborted) return;
      totalBytes += chunk.length;
      if (totalBytes > maxBytes) {
        finishWithError(
          createSmtpError(`Message exceeds maximum allowed size (${live.maxSizeMb} MiB)`, 552),
        );
      }
    });

    stream.on('error', (err) => {
      finishWithError(createSmtpError(`SMTP stream error: ${err.message}`, 451));
    });

    outStream.on('error', (err) => {
      finishWithError(createSmtpError(`Failed to write spool file: ${err.message}`, 451));
    });

    stream.pipe(outStream);

    outStream.on('finish', () => {
      if (aborted) return;
      void (async () => {
        try {
          if (live.chaos.enabled && live.chaos.delayMs > 0) {
            await new Promise((r) => setTimeout(r, Math.min(live.chaos.delayMs, 30_000)));
          }
          const chaosErr = shouldTriggerChaosError(live);
          if (chaosErr) {
            recordMailEvent({
              eventType: 'chaos',
              severity: 'info',
              summary: `Simulated SMTP ${chaosErr.code}: ${chaosErr.message}`,
            });
            cleanupSpool();
            callback(createSmtpError(chaosErr.message, chaosErr.code));
            return;
          }

          if (stream.sizeExceeded) {
            cleanupSpool();
            callback(createSmtpError(`Message exceeds maximum size (${live.maxSizeMb} MiB)`, 552));
            return;
          }

          // Parse MIME from spool file without keeping raw body in heap alongside attachments
          const parsed = await simpleParser(fs.createReadStream(spoolPath));

          const envelopeFrom = session.envelope.mailFrom && typeof session.envelope.mailFrom === 'object'
            ? session.envelope.mailFrom.address
            : '';
          const envelopeTo = (session.envelope.rcptTo || []).map((r) => r.address.toLowerCase());
          const fromHeader = formatAddressObject(parsed.from);
          const firstFrom = parsed.from?.value?.[0];
          const toHeader = formatAddressObject(parsed.to);
          const toAddresses = extractAddresses(parsed.to);
          const ccHeader = formatAddressObject(parsed.cc);
          const bccHeader = formatAddressObject(parsed.bcc);
          const replyToHeader = formatAddressObject(parsed.replyTo);
          const subject = parsed.subject || '';
          const htmlBody = typeof parsed.html === 'string' ? parsed.html : null;
          const textBody = typeof parsed.text === 'string' ? parsed.text : null;

          const mimeStructure: MailMimeNode[] = [];
          const rootCt = parsed.headers.get('content-type');
          mimeStructure.push({
            part: 'root',
            contentType:
              typeof rootCt === 'string'
                ? rootCt
                : rootCt && typeof rootCt === 'object' && 'value' in rootCt
                  ? String((rootCt as { value: unknown }).value)
                  : 'message/rfc822',
            sizeBytes: totalBytes,
          });
          if (textBody) mimeStructure.push({ part: 'text', contentType: 'text/plain', sizeBytes: Buffer.byteLength(textBody, 'utf8') });
          if (htmlBody) mimeStructure.push({ part: 'html', contentType: 'text/html', sizeBytes: Buffer.byteLength(htmlBody, 'utf8') });

          const attachments = (parsed.attachments || []).map((att, idx) => {
            const isInline = att.contentDisposition === 'inline' || Boolean(att.cid);
            mimeStructure.push({
              part: `attachment.${idx + 1}`,
              contentType: att.contentType || 'application/octet-stream',
              sizeBytes: att.size ?? att.content.length,
              filename: att.filename || undefined,
              disposition: att.contentDisposition || (isInline ? 'inline' : 'attachment'),
            });
            return {
              filename: att.filename,
              contentType: att.contentType || 'application/octet-stream',
              contentId: att.cid ? att.cid.replace(/^<|>$/g, '') : null,
              contentDisposition: att.contentDisposition || (isInline ? 'inline' : 'attachment'),
              content: att.content,
              isInline,
            };
          });

          const projectId = matchProjectForMessage({
            rules: live.routingRules,
            toHeader,
            fromHeader,
            subject,
            envelopeTo,
          });

          const resolvedList = sessionRecipients.get(session.id) ?? [];
          sessionRecipients.delete(session.id);
          const deliveries = resolvedList
            .filter((r) => Boolean(r.mailboxId && r.resolvedRecipient && r.routingReason))
            .map((r) => ({
              mailboxId: r.mailboxId!,
              domainId: r.domainId ?? null,
              aliasId: r.aliasId ?? null,
              originalRecipient: r.originalRecipient,
              resolvedRecipient: r.resolvedRecipient!,
              routingReason: r.routingReason!,
            }));

          // Record SMTP session metadata
          const sessionDbId = `sess_${crypto.randomUUID().slice(0, 12)}`;
          try {
            const { db } = ensureDatabaseReady();
            db.insert(mailSmtpSessions)
              .values({
                id: sessionDbId,
                remoteAddress: session.remoteAddress ?? null,
                clientHostname: session.clientHostname ?? null,
                secure: Boolean(session.secure),
                authUser: session.user ? String(session.user) : null,
                envelopeFrom,
                recipientCount: envelopeTo.length,
                acceptedCount: deliveries.length || envelopeTo.length,
                rejectedCount: 0,
                status: 'completed',
                endedAt: new Date().toISOString(),
              })
              .run();
          } catch {
            // non-fatal session logging
          }

          // Durably persist raw .eml, attachments, shared message, and independent per-mailbox deliveries BEFORE accepting SMTP!
          persistCapturedEmail({
            messageId: msgId,
            projectId,
            sessionId: sessionDbId,
            deliveries,
            smtpEnvelopeFrom: envelopeFrom,
            smtpEnvelopeTo: envelopeTo,
            fromHeader,
            fromAddress: (firstFrom?.address || envelopeFrom || '').toLowerCase(),
            fromName: firstFrom?.name || '',
            toHeader,
            toAddresses,
            ccHeader,
            bccHeader,
            replyToHeader,
            subject,
            messageIdHeader: parsed.messageId || null,
            dateHeader: parsed.date ? parsed.date.toISOString() : null,
            htmlBody,
            textBody,
            headers: headersMapToRecord(parsed.headers),
            mimeStructure,
            rawFileSourcePath: spoolPath,
            sizeBytes: totalBytes,
            sessionMeta: {
              remoteAddress: session.remoteAddress,
              clientHostname: session.clientHostname,
              secure: Boolean(session.secure),
              user: session.user ? String(session.user) : null,
              transmissionType: session.transmissionType,
            },
            attachments,
          });

          // Softly enforce maxMessages / retention asynchronously after acceptance
          setImmediate(() => {
            try {
              runMailRetentionCleanup();
            } catch {
              // non-fatal
            }
          });

          overrides?.onMessage?.(msgId);
          callback();
        } catch (err) {
          cleanupSpool();
          recordMailEvent({
            eventType: 'error',
            severity: 'error',
            summary: `Failed to parse/persist incoming email: ${(err as Error).message}`,
          });
          callback(createSmtpError('Failed to process incoming email', 451));
        }
      })();
    });
  };

  const server = new SMTPServer(serverOpts);
  server.on('error', (err) => {
    recordMailEvent({
      eventType: 'error',
      severity: 'error',
      summary: `SMTP server error: ${err.message}`,
    });
  });

  return {
    server,
    host,
    port,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
}
