import { z } from 'zod';
import { jsonError, jsonOk, requireAuth } from '@/server/auth/http';
import { validatePasswordStrength } from '@/server/auth/password';
import { changeUserPassword } from '@/server/auth/service';

export const runtime = 'nodejs';

const changeSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(10).max(256),
});

export async function POST(req: Request) {
  const auth = requireAuth(req);
  if (!auth.ok) return auth.response;

  const parsed = changeSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return jsonError('VALIDATION_ERROR', parsed.error.issues[0]?.message || 'Invalid input.', 400);
  }
  const strength = validatePasswordStrength(parsed.data.newPassword);
  if (!strength.ok) {
    return jsonError('WEAK_PASSWORD', strength.error || 'Password is too weak.', 400);
  }
  const res = await changeUserPassword(
    auth.session.user.id,
    parsed.data.currentPassword,
    parsed.data.newPassword,
    auth.session.sessionId,
  );
  if (!res.ok) return jsonError('PASSWORD_CHANGE_FAILED', res.message, 400);
  return jsonOk({ changed: true });
}
