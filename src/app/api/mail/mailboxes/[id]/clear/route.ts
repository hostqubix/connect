import { jsonError, jsonOk, requireAuth } from '@/server/auth/http';
import { clearMailboxInbox } from '@/server/mail/deliveries';
import { getMailbox } from '@/server/mail/routing';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = requireAuth(req, { permission: 'logs.delete' });
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  const mb = getMailbox(id);
  if (!mb) return jsonError('NOT_FOUND', 'Mailbox not found.', 404);
  let permanent = true;
  try {
    const body = (await req.json()) as { permanent?: boolean };
    if (body?.permanent === false) permanent = false;
  } catch {
    permanent = true;
  }
  const res = clearMailboxInbox(mb.id, permanent);
  return jsonOk(res);
}
