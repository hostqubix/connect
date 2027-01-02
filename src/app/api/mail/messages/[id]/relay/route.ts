import { jsonError, jsonOk, requireAuth } from '@/server/auth/http';
import { relayCapturedMessage } from '@/server/mail/sender';
import { mailRelaySchema } from '@/server/mail/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request, context: { params: Promise<{ id: string }> }) {
  const auth = requireAuth(req, { permission: 'settings.manage' });
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return jsonError('INVALID_JSON', 'Request body must be valid JSON.', 400);
  }

  const parsed = mailRelaySchema.safeParse(body);
  if (!parsed.success) {
    return jsonError('VALIDATION_ERROR', 'Explicit confirmation and valid allowlisted email address are required.', 400, parsed.error.flatten());
  }

  try {
    const res = await relayCapturedMessage({
      messageId: id,
      to: parsed.data.to,
      confirm: parsed.data.confirm,
    });
    return jsonOk(res);
  } catch (err) {
    return jsonError('RELAY_FAILED', (err as Error).message, 400);
  }
}
