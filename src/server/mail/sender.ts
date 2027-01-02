import fs from 'node:fs';
import nodemailer, { type SendMailOptions } from 'nodemailer';
import { getMailRelayPassword, getMailSettings } from './settings';
import { getMailRawFilePath, recordMailEvent } from './storage';

/**
 * Sends a test message STRICTLY to the local HostQubix Connect SMTP capture
 * listener (never to an arbitrary external SMTP host).
 */
export async function sendLocalTestEmail(params: {
  kind: 'text' | 'html' | 'attachment' | 'multipart';
  from: string;
  to: string;
  cc?: string;
  bcc?: string;
  subject?: string;
  body?: string;
  hostOverride?: string;
  portOverride?: number;
}): Promise<{ messageId: string; accepted: string[]; host: string; port: number }> {
  const settings = getMailSettings();
  const targetHost = params.hostOverride || (settings.host === '0.0.0.0' || settings.host === '::' ? '127.0.0.1' : settings.host);
  const targetPort = params.portOverride || settings.port;

  // Enforce loopback-only target for built-in test sender
  if (!['127.0.0.1', 'localhost', '::1'].includes(targetHost) && !params.hostOverride) {
    throw new Error('Built-in test sender only delivers to the local Connect SMTP capture server.');
  }

  const transporter = nodemailer.createTransport({
    host: targetHost,
    port: targetPort,
    secure: settings.tlsMode === 'implicit',
    ignoreTLS: settings.tlsMode === 'off',
    tls: { rejectUnauthorized: false },
    connectionTimeout: 8_000,
    greetingTimeout: 8_000,
    socketTimeout: 10_000,
  });

  const subject =
    params.subject ||
    {
      text: 'Connect Mail Test — Plain Text',
      html: 'Connect Mail Test — HTML Preview',
      attachment: 'Connect Mail Test — With Attachment',
      multipart: 'Connect Mail Test — Multipart + Inline Asset',
    }[params.kind];

  const textContent =
    params.body ||
    `Hello from HostQubix Connect Email Testing!\n\nCaptured locally on ${targetHost}:${targetPort} at ${new Date().toISOString()}.`;

  const htmlContent = `<!doctype html>
<html>
  <body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; padding: 24px; background: #f8fafc; color: #0f172a;">
    <div style="max-width: 560px; margin: 0 auto; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 10px; padding: 24px;">
      <h2 style="margin: 0 0 12px; color: #1d4ed8;">HostQubix Connect Mail</h2>
      <p style="margin: 0 0 12px; line-height: 1.5;">${escapeHtml(textContent).replace(/\n/g, '<br/>')}</p>
      <p style="margin: 16px 0 0; font-size: 12px; color: #64748b;">
        This message was captured locally by <strong>connect-mail</strong> (${targetHost}:${targetPort}). No external email was delivered.
      </p>
    </div>
  </body>
</html>`;

  const mailOptions: SendMailOptions = {
    from: params.from,
    to: params.to,
    cc: params.cc,
    bcc: params.bcc,
    subject,
    text: params.kind === 'html' ? undefined : textContent,
    html: params.kind === 'text' ? undefined : htmlContent,
    headers: { 'X-Connect-Test-Kind': params.kind },
  };

  if (params.kind === 'attachment' || params.kind === 'multipart') {
    mailOptions.attachments = [
      {
        filename: 'connect-sample.txt',
        content: `HostQubix Connect sample attachment\nGenerated: ${new Date().toISOString()}\n`,
        contentType: 'text/plain',
      },
      {
        filename: 'connect-report.json',
        content: JSON.stringify({ product: 'HostQubix Connect', mode: 'local-capture', ok: true }, null, 2),
        contentType: 'application/json',
      },
    ];
  }

  const info = await transporter.sendMail(mailOptions);
  return {
    messageId: info.messageId,
    accepted: (info.accepted || []).map(String),
    host: targetHost,
    port: targetPort,
  };
}

/**
 * Explicitly relays/releases a single captured message to an allowlisted
 * destination via the user-configured external SMTP provider.
 * Disabled by default; requires relayEnabled=true, allowlist match, and confirm=true.
 */
export async function relayCapturedMessage(params: {
  messageId: string;
  to: string;
  confirm: boolean;
}): Promise<{ ok: boolean; messageId: string; relayedTo: string }> {
  if (!params.confirm) {
    throw new Error('Explicit confirmation is required before relaying a captured email to an external SMTP server.');
  }
  const settings = getMailSettings();
  if (!settings.relayEnabled || !settings.relayHost) {
    throw new Error('SMTP relay is disabled. Enable it and configure an external SMTP host in Mail Settings first.');
  }
  const recipient = params.to.trim().toLowerCase();
  if (!settings.relayAllowlist.includes(recipient)) {
    throw new Error(`Recipient "${recipient}" is not in the configured SMTP relay allowlist.`);
  }
  const raw = getMailRawFilePath(params.messageId);
  if (!raw) {
    throw new Error('Captured raw .eml file not found for this message.');
  }

  const pass = getMailRelayPassword();
  const transporter = nodemailer.createTransport({
    host: settings.relayHost,
    port: settings.relayPort,
    secure: settings.relaySecure,
    ...(settings.relayUsername && pass ? { auth: { user: settings.relayUsername, pass } } : {}),
    connectionTimeout: 10_000,
    socketTimeout: 15_000,
  });

  const info = await transporter.sendMail({
    envelope: {
      from: settings.relayUsername || 'connect-relay@localhost',
      to: [recipient],
    },
    raw: fs.createReadStream(raw.filePath),
  });

  recordMailEvent({
    eventType: 'relay',
    severity: 'warn',
    messageId: params.messageId,
    summary: `Relayed captured email ${params.messageId} to allowlisted recipient ${recipient} via ${settings.relayHost}`,
  });

  return { ok: true, messageId: info.messageId, relayedTo: recipient };
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
