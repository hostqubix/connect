import { jsonError, jsonOk, requireAuth } from '@/server/auth/http';
import { deleteMailDomain, getMailDomain, updateMailDomain } from '@/server/mail/routing';
import { recordMailEvent } from '@/server/mail/storage';
import { mailDomainPatchSchema } from '@/server/mail/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = requireAuth(req, { permission: 'traffic.metadata.view', checkCsrf: false });
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  const dom = getMailDomain(id);
  if (!dom) return jsonError('NOT_FOUND', 'Domain not found.', 404);
  return jsonOk(dom);
}

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = requireAuth(req, { permission: 'projects.execute' });
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  let body: unknown;
  try { body = await req.json(); } catch { return jsonError('INVALID_JSON', 'Invalid JSON body.', 400); }
  const parsed = mailDomainPatchSchema.safeParse(body);
  if (!parsed.success) return jsonError('VALIDATION_ERROR', 'Invalid domain update.', 400, parsed.error.flatten());
  const updated = updateMailDomain(id, parsed.data);
  if (!updated) return jsonError('NOT_FOUND', 'Domain not found.', 404);
  recordMailEvent({ eventType: 'domain', domainId: updated.id, summary: `Updated domain "${updated.name}"` });
  return jsonOk(updated);
}

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = requireAuth(req, { permission: 'logs.delete' });
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  const res = deleteMailDomain(id);
  if (!res.ok) return jsonError('DELETE_BLOCKED', res.error || 'Could not delete domain.', 400);
  recordMailEvent({ eventType: 'domain', domainId: id, summary: `Deleted domain ${id}` });
  return jsonOk({ deleted: true, id });
}
