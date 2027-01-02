import { jsonError, jsonOk, requireAuth } from '@/server/auth/http';
import { sendLocalTestEmail } from '@/server/mail/sender';
import { mailSendTestSchema } from '@/server/mail/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const auth = requireAuth(req, { permission: 'projects.execute' });
  if (!auth.ok) return auth.response;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return jsonError('INVALID_JSON', 'Request body must be valid JSON.', 400);
  }

  const parsed = mailSendTestSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError('VALIDATION_ERROR', 'Invalid test email payload.', 400, parsed.error.flatten());
  }

  try {
    const res = await sendLocalTestEmail(parsed.data);
    return jsonOk(res);
  } catch (err) {
    return jsonError(
      'SEND_FAILED',
      `Failed to send test email to local SMTP capture server: ${(err as Error).message}`,
      502,
    );
  }
}
