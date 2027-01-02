import fs from 'node:fs';
import { jsonError, requireAuth } from '@/server/auth/http';
import { getMailRawFilePath } from '@/server/mail/storage';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  const auth = requireAuth(req, { permission: 'traffic.metadata.view', checkCsrf: false });
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const raw = getMailRawFilePath(id);
  if (!raw) return jsonError('NOT_FOUND', 'Raw message not found.', 404);

  const buf = fs.readFileSync(raw.filePath);
  const inline = new URL(req.url).searchParams.get('inline') === '1';
  const asciiName = raw.filename.replace(/[^\x20-\x7E]/g, '_').replace(/["\r\n\\]/g, '_');
  const utf8Name = encodeURIComponent(raw.filename);

  return new Response(buf, {
    headers: {
      'Content-Type': inline ? 'text/plain; charset=utf-8' : 'message/rfc822',
      'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${asciiName}"; filename*=UTF-8''${utf8Name}`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
    },
  });
}
