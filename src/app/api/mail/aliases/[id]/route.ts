import { jsonError, jsonOk, requireAuth } from '@/server/auth/http';
import { deleteMailAlias, updateMailAlias } from '@/server/mail/routing';
import { recordMailEvent } from '@/server/mail/storage';
import { mailAliasPatchSchema } from '@/server/mail/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = requireAuth(req, { permission: 'projects.execute' });
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  let body: unknown;
  try { body = await req.json(); } catch { return jsonError('INVALID_JSON', 'Invalid JSON body.', 400); }
  const parsed = mailAliasPatchSchema.safeParse(body);
  if (!parsed.success) return jsonError('VALIDATION_ERROR', 'Invalid alias update.', 400, parsed.error.flatten());
  const updated = updateMailAlias(id, parsed.data);
  if (!updated) return jsonError('NOT_FOUND', 'Alias not found.', 404);
  return jsonOk(updated);
}

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = requireAuth(req, { permission: 'logs.delete' });
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  const ok = deleteMailAlias(id);
  if (!ok) return jsonError('NOT_FOUND', 'Alias not found.', 404);
  recordMailEvent({ eventType: 'alias', summary: `Deleted alias ${id}` });
  return jsonOk({ deleted: true, id });
}
