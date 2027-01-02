import { jsonError, jsonOk, requireAuth } from '@/server/auth/http';
import { getMailMessageDetail } from '@/server/mail/storage';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  const auth = requireAuth(req, { permission: 'traffic.metadata.view', checkCsrf: false });
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const detail = getMailMessageDetail(id);
  if (!detail) return jsonError('NOT_FOUND', 'Email message not found.', 404);
  return jsonOk({ attachments: detail.attachments });
}
