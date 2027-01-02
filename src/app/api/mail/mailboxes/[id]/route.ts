import { jsonError, jsonOk, requireAuth } from '@/server/auth/http';
import { deleteMailboxSafely } from '@/server/mail/deliveries';
import { getMailbox, updateMailbox } from '@/server/mail/routing';
import { recordMailEvent } from '@/server/mail/storage';
import { mailMailboxPatchSchema } from '@/server/mail/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = requireAuth(req, { permission: 'traffic.metadata.view', checkCsrf: false });
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  const mb = getMailbox(id);
  if (!mb) return jsonError('NOT_FOUND', 'Mailbox not found.', 404);
  return jsonOk(mb);
}

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = requireAuth(req, { permission: 'projects.execute' });
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  let body: unknown;
  try { body = await req.json(); } catch { return jsonError('INVALID_JSON', 'Invalid JSON body.', 400); }
  const parsed = mailMailboxPatchSchema.safeParse(body);
  if (!parsed.success) return jsonError('VALIDATION_ERROR', 'Invalid mailbox update.', 400, parsed.error.flatten());
  const updated = updateMailbox(id, parsed.data);
  if (!updated) return jsonError('NOT_FOUND', 'Mailbox not found.', 404);
  recordMailEvent({ eventType: 'mailbox', mailboxId: updated.id, domainId: updated.domainId, summary: `Updated mailbox "${updated.address}"` });
  return jsonOk(updated);
}

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = requireAuth(req, { permission: 'logs.delete' });
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  const res = deleteMailboxSafely(id);
  if (!res.ok) return jsonError('DELETE_BLOCKED', res.error || 'Could not delete mailbox.', 400);
  return jsonOk({ deleted: true, id, sharedRemoved: res.sharedRemoved });
}
