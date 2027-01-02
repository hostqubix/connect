import { jsonError, jsonOk, requireAuth } from '@/server/auth/http';
import { createMailbox, listMailboxes } from '@/server/mail/routing';
import { recordMailEvent } from '@/server/mail/storage';
import { mailMailboxCreateSchema } from '@/server/mail/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const auth = requireAuth(req, { permission: 'traffic.metadata.view', checkCsrf: false });
  if (!auth.ok) return auth.response;
  const sp = new URL(req.url).searchParams;
  const mailboxes = listMailboxes({
    domainId: sp.get('domainId') ?? undefined,
    projectId: sp.get('projectId') ?? undefined,
    search: sp.get('search') ?? undefined,
  });
  return jsonOk({ mailboxes });
}

export async function POST(req: Request) {
  const auth = requireAuth(req, { permission: 'projects.execute' });
  if (!auth.ok) return auth.response;
  let body: unknown;
  try { body = await req.json(); } catch { return jsonError('INVALID_JSON', 'Invalid JSON body.', 400); }
  const parsed = mailMailboxCreateSchema.safeParse(body);
  if (!parsed.success) return jsonError('VALIDATION_ERROR', 'Invalid mailbox fields.', 400, parsed.error.flatten());
  try {
    const mb = createMailbox(parsed.data);
    recordMailEvent({ eventType: 'mailbox', mailboxId: mb.id, domainId: mb.domainId, summary: `Created mailbox "${mb.address}"` });
    return jsonOk(mb, {}, 201);
  } catch (err) {
    return jsonError('MAILBOX_ERROR', (err as Error).message, 409);
  }
}
