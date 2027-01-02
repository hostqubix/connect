import { jsonError, jsonOk, requireAuth } from '@/server/auth/http';
import { listMailDeliveries } from '@/server/mail/deliveries';
import { getMailbox } from '@/server/mail/routing';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = requireAuth(req, { permission: 'traffic.metadata.view', checkCsrf: false });
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  const mb = getMailbox(id);
  if (!mb) return jsonError('NOT_FOUND', 'Mailbox not found.', 404);
  const { folderCounts } = listMailDeliveries({ mailboxId: mb.id, folder: 'all', limit: 1 });
  return jsonOk({ mailbox: mb, folderCounts });
}
