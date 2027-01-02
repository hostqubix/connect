import { jsonError, jsonOk, requireAuth } from '@/server/auth/http';
import { hasPermission } from '@/server/auth/service';
import { bulkMailDeliveries } from '@/server/mail/deliveries';
import { mailDeliveryBulkSchema } from '@/server/mail/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const auth = requireAuth(req, { permission: 'projects.execute' });
  if (!auth.ok) return auth.response;
  let body: unknown;
  try { body = await req.json(); } catch { return jsonError('INVALID_JSON', 'Invalid JSON body.', 400); }
  const parsed = mailDeliveryBulkSchema.safeParse(body);
  if (!parsed.success) return jsonError('VALIDATION_ERROR', 'Invalid bulk payload.', 400, parsed.error.flatten());
  if ((parsed.data.action === 'delete' || parsed.data.action === 'trash') && !hasPermission(auth.session.user, 'logs.delete')) {
    return jsonError('FORBIDDEN', 'Missing required permission: logs.delete.', 403);
  }
  return jsonOk(bulkMailDeliveries(parsed.data));
}
