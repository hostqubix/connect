import { jsonOk, requireAuth } from '@/server/auth/http';

export const runtime = 'nodejs';

export async function GET(req: Request) {
  const auth = requireAuth(req, { checkCsrf: false });
  if (!auth.ok) return auth.response;

  return jsonOk({
    user: auth.session.user,
    sessionId: auth.session.sessionId,
    expiresAt: auth.session.expiresAt,
  });
}
