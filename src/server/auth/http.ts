import crypto from 'node:crypto';
import { cookies } from 'next/headers';
import { NextResponse, type NextRequest } from 'next/server';
import {
  CSRF_COOKIE_NAME,
  CSRF_HEADER_NAME,
  SESSION_COOKIE_NAME,
  type Permission,
} from '@/config/constants';
import { isAllowedLocalHostHeader, isSafeRedirectOrigin } from '@/server/security/validation';
import { logSecurityEvent } from '@/server/logging/logger';
import {
  getSessionFromToken,
  hasPermission,
  verifyCsrfToken,
  type SessionRecord,
} from './service';

export interface ApiSuccess<T> {
  success: true;
  data: T;
  error: null;
  meta: Record<string, unknown>;
}

export interface ApiFailure {
  success: false;
  data: null;
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
  meta: Record<string, unknown>;
}

export function jsonOk<T>(data: T, meta: Record<string, unknown> = {}, status = 200): NextResponse {
  const payload: ApiSuccess<T> = {
    success: true,
    data,
    error: null,
    meta: { requestId: crypto.randomUUID(), ...meta },
  };
  return NextResponse.json(payload, { status });
}

export function jsonError(
  code: string,
  message: string,
  status = 400,
  details?: unknown,
  meta: Record<string, unknown> = {},
): NextResponse {
  const payload: ApiFailure = {
    success: false,
    data: null,
    error: { code, message, ...(details !== undefined ? { details } : {}) },
    meta: { requestId: crypto.randomUUID(), ...meta },
  };
  return NextResponse.json(payload, { status });
}

export function shouldUseSecureCookies(req?: Request): boolean {
  if (process.env.HOSTQUBIX_COOKIE_SECURE === 'true') return true;
  if (process.env.HOSTQUBIX_COOKIE_SECURE === 'false') return false;
  const publicUrl = process.env.HOSTQUBIX_PUBLIC_URL || '';
  if (publicUrl.startsWith('https://')) return true;
  if (req) {
    try {
      if (new URL(req.url).protocol === 'https:') return true;
    } catch {
      // ignore
    }
  }
  return false;
}

export function setAuthCookies(
  response: NextResponse,
  sessionToken: string,
  csrfToken: string,
  expiresAt: string,
  req?: Request,
): void {
  const secure = shouldUseSecureCookies(req);
  const expires = new Date(expiresAt);

  response.cookies.set(SESSION_COOKIE_NAME, sessionToken, {
    httpOnly: true,
    sameSite: 'lax',
    secure,
    path: '/',
    expires,
  });

  response.cookies.set(CSRF_COOKIE_NAME, csrfToken, {
    httpOnly: false,
    sameSite: 'lax',
    secure,
    path: '/',
    expires,
  });
}

export function clearAuthCookies(response: NextResponse): void {
  response.cookies.delete(SESSION_COOKIE_NAME);
  response.cookies.delete(CSRF_COOKIE_NAME);
}

export function getRequestClientIp(req: Request): string {
  // Do not trust arbitrary forwarded IP headers on local management APIs
  const anyReq = req as unknown as { ip?: string };
  return anyReq.ip || '127.0.0.1';
}

export function validateLocalRequestHeaders(req: Request): { ok: true } | { ok: false; response: NextResponse } {
  const host = req.headers.get('host');
  const rawExtra = process.env.CONNECT_ALLOWED_HOSTS || process.env.HOSTQUBIX_ALLOWED_HOSTS;
  const extraHosts = rawExtra
    ? rawExtra.split(',').map((h) => h.trim()).filter(Boolean)
    : undefined;

  if (host && !isAllowedLocalHostHeader(host, extraHosts)) {
    logSecurityEvent({
      severity: 'high',
      eventType: 'invalid_host_header',
      message: `Rejected management API request with disallowed Host header: ${host}`,
    });
    return {
      ok: false,
      response: jsonError('INVALID_HOST', 'Disallowed Host header.', 403),
    };
  }

  const origin = req.headers.get('origin');
  if (origin && !isSafeRedirectOrigin(origin, host, extraHosts)) {
    logSecurityEvent({
      severity: 'high',
      eventType: 'invalid_origin_header',
      message: `Rejected management API request with disallowed Origin header: ${origin}`,
    });
    return {
      ok: false,
      response: jsonError('INVALID_ORIGIN', 'Cross-origin request rejected.', 403),
    };
  }

  return { ok: true };
}

export async function getServerSession(): Promise<SessionRecord | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  return getSessionFromToken(token);
}

export function getSessionFromRequest(req: NextRequest | Request): SessionRecord | null {
  const cookieHeader = req.headers.get('cookie') || '';
  const match = cookieHeader
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${SESSION_COOKIE_NAME}=`));
  const token = match ? decodeURIComponent(match.slice(SESSION_COOKIE_NAME.length + 1)) : null;
  return getSessionFromToken(token);
}

export function requireAuth(
  req: NextRequest | Request,
  options: { permission?: Permission; checkCsrf?: boolean } = {},
): { ok: true; session: SessionRecord } | { ok: false; response: NextResponse } {
  const headerCheck = validateLocalRequestHeaders(req);
  if (!headerCheck.ok) return headerCheck;

  const session = getSessionFromRequest(req);
  if (!session) {
    return {
      ok: false,
      response: jsonError('UNAUTHORIZED', 'Authentication required. Please sign in.', 401),
    };
  }

  const method = req.method.toUpperCase();
  const needsCsrf = options.checkCsrf ?? ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method);
  if (needsCsrf) {
    const headerCsrf = req.headers.get(CSRF_HEADER_NAME);
    if (!verifyCsrfToken(session, headerCsrf)) {
      logSecurityEvent({
        severity: 'warn',
        eventType: 'csrf_validation_failed',
        message: `CSRF validation failed for ${method} ${new URL(req.url).pathname}`,
      });
      return {
        ok: false,
        response: jsonError('CSRF_INVALID', 'Invalid or missing CSRF token.', 403),
      };
    }
  }

  if (options.permission && !hasPermission(session.user, options.permission)) {
    return {
      ok: false,
      response: jsonError(
        'FORBIDDEN',
        `Missing required permission: ${options.permission}.`,
        403,
      ),
    };
  }

  return { ok: true, session };
}

export function getOrCreateCorrelationId(req: Request): string {
  const incoming = req.headers.get('x-correlation-id');
  if (incoming && /^[A-Za-z0-9\-_]{8,64}$/.test(incoming)) {
    return incoming;
  }
  return crypto.randomUUID();
}
