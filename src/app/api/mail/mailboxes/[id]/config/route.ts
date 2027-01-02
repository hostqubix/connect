import { jsonError, jsonOk, requireAuth } from '@/server/auth/http';
import { getMailbox } from '@/server/mail/routing';
import { getMailSettings } from '@/server/mail/settings';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = requireAuth(req, { permission: 'traffic.metadata.view', checkCsrf: false });
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  const mb = getMailbox(id);
  if (!mb) return jsonError('NOT_FOUND', 'Mailbox not found.', 404);
  const s = getMailSettings();
  const host = s.host === '0.0.0.0' || s.host === '::' ? '127.0.0.1' : s.host;
  const authUser = mb.authUsername || s.authUsername || null;
  const enc = s.tlsMode === 'implicit' ? 'ssl' : s.tlsMode === 'starttls' ? 'tls' : 'null';

  return jsonOk({
    mailbox: { id: mb.id, address: mb.address, displayName: mb.displayName },
    smtp: { host, port: s.port, tlsMode: s.tlsMode, authMode: s.authMode, username: authUser },
    snippets: {
      laravel: `MAIL_MAILER=smtp\nMAIL_HOST=${host}\nMAIL_PORT=${s.port}\nMAIL_USERNAME=${authUser ?? 'null'}\nMAIL_PASSWORD=${s.authMode === 'required' ? 'your-password' : 'null'}\nMAIL_ENCRYPTION=${enc}\nMAIL_FROM_ADDRESS="app@${mb.domainName}"\nMAIL_FROM_NAME="${mb.displayName}"`,
      nodemailer: `import nodemailer from 'nodemailer';\n\nconst transporter = nodemailer.createTransport({\n  host: '${host}',\n  port: ${s.port},\n  secure: ${s.tlsMode === 'implicit'},\n  ignoreTLS: ${s.tlsMode === 'off'},\n});\n\nawait transporter.sendMail({\n  from: 'app@${mb.domainName}',\n  to: '${mb.address}',\n  subject: 'Hello ${mb.displayName}',\n  text: 'Delivered into mailbox ${mb.address}.',\n});`,
      django: `EMAIL_BACKEND = "django.core.mail.backends.smtp.EmailBackend"\nEMAIL_HOST = "${host}"\nEMAIL_PORT = ${s.port}\nEMAIL_USE_TLS = ${s.tlsMode === 'starttls' ? 'True' : 'False'}\nEMAIL_USE_SSL = ${s.tlsMode === 'implicit' ? 'True' : 'False'}`,
      symfony: `MAILER_DSN=smtp://${host}:${s.port}`,
    },
  });
}
