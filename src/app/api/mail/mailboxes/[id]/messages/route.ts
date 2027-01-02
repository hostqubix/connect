import { jsonError, jsonOk, requireAuth } from '@/server/auth/http';
import { listMailDeliveries, type MailFolder } from '@/server/mail/deliveries';
import { getMailbox } from '@/server/mail/routing';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = requireAuth(req, { permission: 'traffic.metadata.view', checkCsrf: false });
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  const mb = getMailbox(id);
  if (!mb) return jsonError('NOT_FOUND', 'Mailbox not found.', 404);

  const sp = new URL(req.url).searchParams;
  const folder = (sp.get('folder') || 'inbox') as MailFolder;
  const res = listMailDeliveries({
    mailboxId: mb.id,
    folder,
    search: sp.get('search') ?? undefined,
    from: sp.get('from') ?? undefined,
    to: sp.get('to') ?? undefined,
    subject: sp.get('subject') ?? undefined,
    tag: sp.get('tag') ?? undefined,
    hasAttachments: sp.get('hasAttachments') === 'true' || sp.get('hasAttachments') === '1',
    sort: sp.get('sort') === 'asc' ? 'asc' : 'desc',
    limit: sp.get('limit') ? Number(sp.get('limit')) : 50,
    offset: sp.get('offset') ? Number(sp.get('offset')) : 0,
  });

  return jsonOk({ mailbox: mb, ...res });
}
