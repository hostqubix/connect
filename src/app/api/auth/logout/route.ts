import { clearAuthCookies, getSessionFromRequest, jsonOk } from '@/server/auth/http';
import { revokeSession } from '@/server/auth/service';
import { logAuthEvent } from '@/server/logging/logger';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  const session = getSessionFromRequest(req);
  if (session) {
    revokeSession(session.sessionId);
    logAuthEvent({
      userId: session.user.id,
      email: session.user.email,
      eventType: 'logout',
    });
  }
  const response = jsonOk({ loggedOut: true });
  clearAuthCookies(response);
  return response;
}
