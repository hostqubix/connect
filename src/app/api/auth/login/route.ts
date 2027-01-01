import { z } from 'zod';
import {
  getRequestClientIp,
  jsonError,
  jsonOk,
  setAuthCookies,
  validateLocalRequestHeaders,
} from '@/server/auth/http';
import { authenticateUser } from '@/server/auth/service';

export const runtime = 'nodejs';

const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
  totpCode: z.string().trim().optional(),
  recoveryCode: z.string().trim().optional(),
  rememberMe: z.boolean().optional(),
});

export async function POST(req: Request) {
  const headerCheck = validateLocalRequestHeaders(req);
  if (!headerCheck.ok) return headerCheck.response;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return jsonError('INVALID_JSON', 'Request body must be valid JSON.', 400);
  }

  const parsed = loginSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError('VALIDATION_ERROR', 'Please provide a valid email and password.', 400);
  }

  const result = await authenticateUser({
    ...parsed.data,
    ipAddress: getRequestClientIp(req),
    userAgent: req.headers.get('user-agent'),
  });

  if (!result.ok) {
    const status =
      result.code === 'RATE_LIMITED'
        ? 429
        : result.code === 'TOTP_REQUIRED'
          ? 200
          : result.code === 'ACCOUNT_LOCKED'
            ? 423
            : 401;
    return jsonError(result.code, result.message, status);
  }

  const response = jsonOk({
    user: result.user,
    expiresAt: result.expiresAt,
  });
  setAuthCookies(response, result.sessionToken, result.csrfToken, result.expiresAt, req);
  return response;
}
