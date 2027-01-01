import {
  clearAuthCookies,
  getSessionFromRequest,
  jsonError,
  jsonOk,
  validateLocalRequestHeaders,
} from '@/server/auth/http';
import { revokeSession, verifyCsrfToken } from '@/server/auth/service';
import { CSRF_HEADER_NAME } from '@/config/constants';
import { logAuthEvent } from '@/server/logging/logger';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  const headerCheck = validateLocalRequestHeaders(req);
  if (!headerCheck.ok) return headerCheck.response;

  const session = getSessionFromRequest(req);
  if (session) {
    const headerCsrf = req.headers.get(CSRF_HEADER_NAME);
    if (!verifyCsrfToken(session, headerCsrf)) {
      return jsonError('CSRF_INVALID', 'Invalid or missing CSRF token.', 403);
    }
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
