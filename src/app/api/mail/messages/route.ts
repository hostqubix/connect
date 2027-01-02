import { jsonError, jsonOk, requireAuth } from '@/server/auth/http';
import { clearAllMailMessages, listMailMessages } from '@/server/mail/storage';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const auth = requireAuth(req, { permission: 'traffic.metadata.view', checkCsrf: false });
  if (!auth.ok) return auth.response;

  const sp = new URL(req.url).searchParams;
  const result = listMailMessages({
    search: sp.get('search') ?? undefined,
    from: sp.get('from') ?? undefined,
    to: sp.get('to') ?? undefined,
    subject: sp.get('subject') ?? undefined,
    tag: sp.get('tag') ?? undefined,
    projectId: sp.get('projectId') ?? undefined,
    unreadOnly: sp.get('unread') === 'true' || sp.get('unread') === '1',
    starredOnly: sp.get('starred') === 'true' || sp.get('starred') === '1',
    dateFrom: sp.get('dateFrom') ?? undefined,
    dateTo: sp.get('dateTo') ?? undefined,
    sort: sp.get('sort') === 'asc' ? 'asc' : 'desc',
    limit: sp.get('limit') ? Number(sp.get('limit')) : 50,
    offset: sp.get('offset') ? Number(sp.get('offset')) : 0,
  });

  return jsonOk(result);
}

export async function DELETE(req: Request) {
  const auth = requireAuth(req, { permission: 'logs.delete' });
  if (!auth.ok) return auth.response;

  const sp = new URL(req.url).searchParams;
  let confirmed = sp.get('confirm') === 'true' || sp.get('confirm') === '1';
  if (!confirmed) {
    try {
      const body = (await req.json()) as { confirm?: boolean };
      confirmed = body?.confirm === true;
    } catch {
      confirmed = false;
    }
  }
  if (!confirmed) {
    return jsonError('CONFIRMATION_REQUIRED', 'Pass confirm=true to delete all captured emails.', 400);
  }

  const res = clearAllMailMessages();
  return jsonOk(res);
}
