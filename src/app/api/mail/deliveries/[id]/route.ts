import { jsonError, jsonOk, requireAuth } from '@/server/auth/http';
import {
  deleteMailDeliveryPermanently,
  getMailDeliveryDetail,
  updateMailDelivery,
} from '@/server/mail/deliveries';
import { mailDeliveryPatchSchema } from '@/server/mail/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = requireAuth(req, { permission: 'traffic.metadata.view', checkCsrf: false });
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  const allowRemoteImages = new URL(req.url).searchParams.get('allowRemoteImages') === '1';
  const detail = getMailDeliveryDetail(id, { allowRemoteImages });
  if (!detail) return jsonError('NOT_FOUND', 'Email delivery not found.', 404);
  return jsonOk(detail);
}

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = requireAuth(req, { permission: 'projects.execute' });
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  let body: unknown;
  try { body = await req.json(); } catch { return jsonError('INVALID_JSON', 'Invalid JSON body.', 400); }
  const parsed = mailDeliveryPatchSchema.safeParse(body);
  if (!parsed.success) return jsonError('VALIDATION_ERROR', 'Invalid delivery update.', 400, parsed.error.flatten());
  const ok = updateMailDelivery(id, parsed.data);
  if (!ok) return jsonError('NOT_FOUND', 'Email delivery not found.', 404);
  return jsonOk({ updated: true, id });
}

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = requireAuth(req, { permission: 'logs.delete' });
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  const permanent = new URL(req.url).searchParams.get('permanent') === '1';
  if (permanent) {
    const res = deleteMailDeliveryPermanently(id);
    if (!res.deleted) return jsonError('NOT_FOUND', 'Email delivery not found.', 404);
    return jsonOk(res);
  }
  const ok = updateMailDelivery(id, { isTrashed: true });
  if (!ok) return jsonError('NOT_FOUND', 'Email delivery not found.', 404);
  return jsonOk({ trashed: true, id });
}
