import { jsonOk, requireAuth } from '@/server/auth/http';
import { listMailDeliveries, type MailFolder } from '@/server/mail/deliveries';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const auth = requireAuth(req, { permission: 'traffic.metadata.view', checkCsrf: false });
  if (!auth.ok) return auth.response;
  const sp = new URL(req.url).searchParams;
  const res = listMailDeliveries({
    mailboxId: sp.get('mailboxId') ?? undefined,
    domainId: sp.get('domainId') ?? undefined,
    projectId: sp.get('projectId') ?? undefined,
    folder: (sp.get('folder') || 'all') as MailFolder,
    search: sp.get('search') ?? undefined,
    from: sp.get('from') ?? undefined,
    to: sp.get('to') ?? undefined,
    subject: sp.get('subject') ?? undefined,
    tag: sp.get('tag') ?? undefined,
    hasAttachments: sp.get('hasAttachments') === 'true' || sp.get('hasAttachments') === '1',
    dateFrom: sp.get('dateFrom') ?? undefined,
    dateTo: sp.get('dateTo') ?? undefined,
    sort: sp.get('sort') === 'asc' ? 'asc' : 'desc',
    limit: sp.get('limit') ? Number(sp.get('limit')) : 50,
    offset: sp.get('offset') ? Number(sp.get('offset')) : 0,
  });
  return jsonOk(res);
}
