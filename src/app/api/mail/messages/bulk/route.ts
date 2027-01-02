import { jsonError, jsonOk, requireAuth } from '@/server/auth/http';
import { hasPermission } from '@/server/auth/service';
import { bulkMailAction } from '@/server/mail/storage';
import { mailBulkActionSchema } from '@/server/mail/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const auth = requireAuth(req, { permission: 'projects.execute' });
  if (!auth.ok) return auth.response;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return jsonError('INVALID_JSON', 'Request body must be valid JSON.', 400);
  }

  const parsed = mailBulkActionSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError('VALIDATION_ERROR', 'Invalid bulk action payload.', 400, parsed.error.flatten());
  }

  if (parsed.data.action === 'delete' && !hasPermission(auth.session.user, 'logs.delete')) {
    return jsonError('FORBIDDEN', 'Missing required permission: logs.delete.', 403);
  }

  const res = bulkMailAction(parsed.data);
  return jsonOk(res);
}
