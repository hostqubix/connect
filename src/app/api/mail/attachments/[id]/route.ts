import fs from 'node:fs';
import { jsonError, requireAuth } from '@/server/auth/http';
import { getMailAttachmentFile } from '@/server/mail/storage';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const SAFE_INLINE_IMAGES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/gif',
  'image/webp',
]);

export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  const auth = requireAuth(req, { permission: 'traffic.metadata.view', checkCsrf: false });
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const att = getMailAttachmentFile(id);
  if (!att) return jsonError('NOT_FOUND', 'Attachment not found.', 404);

  const buf = fs.readFileSync(att.filePath);
  const wantInline = new URL(req.url).searchParams.get('inline') === '1';
  const ct = att.info.contentType.toLowerCase().split(';')[0]!.trim();
  // Never serve SVG/HTML/JS inline to prevent XSS
  const allowInline = wantInline && SAFE_INLINE_IMAGES.has(ct);
  const asciiName = att.info.filename.replace(/[^\x20-\x7E]/g, '_').replace(/["\r\n\\]/g, '_');
  const utf8Name = encodeURIComponent(att.info.filename);

  return new Response(buf, {
    headers: {
      'Content-Type': allowInline ? ct : att.info.contentType || 'application/octet-stream',
      'Content-Disposition': `${allowInline ? 'inline' : 'attachment'}; filename="${asciiName}"; filename*=UTF-8''${utf8Name}`,
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Cache-Control': 'private, no-store',
    },
  });
}
