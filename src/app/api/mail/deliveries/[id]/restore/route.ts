import { jsonError, jsonOk, requireAuth } from '@/server/auth/http';
import { updateMailDelivery } from '@/server/mail/deliveries';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = requireAuth(req, { permission: 'projects.execute' });
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  const ok = updateMailDelivery(id, { isTrashed: false });
  if (!ok) return jsonError('NOT_FOUND', 'Email delivery not found.', 404);
  return jsonOk({ restored: true, id });
}
