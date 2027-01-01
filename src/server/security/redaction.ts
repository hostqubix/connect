import {
  EXCLUDED_BODY_CAPTURE_PATH_PATTERNS,
  REDACTION_MARKER,
  SENSITIVE_FIELD_PATTERNS,
  SENSITIVE_HEADER_NAMES,
} from '@/config/constants';

export interface RedactionOptions {
  extraHeaderNames?: string[];
  extraFieldNames?: string[];
  maxDepth?: number;
}

const DEFAULT_SENSITIVE_HEADERS = new Set<string>(SENSITIVE_HEADER_NAMES);
const CARD_LIKE_REGEX = /\b(?:\d[ -]*?){13,19}\b/g;
const BEARER_REGEX = /\b(Bearer\s+)[A-Za-z0-9\-._~+/]+=*/gi;
const PEM_KEY_REGEX = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g;
const JWT_REGEX = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;

export function isSensitiveKey(key: string, extraFieldNames?: string[]): boolean {
  const normalized = key.trim().toLowerCase();
  if (extraFieldNames?.some((n) => n.toLowerCase() === normalized)) {
    return true;
  }
  if (DEFAULT_SENSITIVE_HEADERS.has(normalized)) {
    return true;
  }
  return SENSITIVE_FIELD_PATTERNS.some((pattern) => pattern.test(normalized));
}

export function isSensitiveHeader(name: string, extraHeaderNames?: string[]): boolean {
  const normalized = name.trim().toLowerCase();
  if (DEFAULT_SENSITIVE_HEADERS.has(normalized)) return true;
  if (extraHeaderNames?.some((h) => h.toLowerCase() === normalized)) return true;
  return (
    normalized.includes('authorization') ||
    normalized.includes('cookie') ||
    normalized.includes('secret') ||
    normalized.includes('token') ||
    normalized.includes('api-key') ||
    normalized.includes('apikey')
  );
}

export function redactStringSecrets(input: string): string {
  return input
    .replace(PEM_KEY_REGEX, REDACTION_MARKER)
    .replace(BEARER_REGEX, `$1${REDACTION_MARKER}`)
    .replace(JWT_REGEX, REDACTION_MARKER)
    .replace(CARD_LIKE_REGEX, (match) => {
      const digits = match.replace(/\D/g, '');
      return digits.length >= 13 && digits.length <= 19 ? REDACTION_MARKER : match;
    });
}

export function redactHeaders(
  headers: Record<string, string | string[] | number | undefined> | null | undefined,
  options?: RedactionOptions,
): Record<string, string | string[]> {
  const result: Record<string, string | string[]> = {};
  if (!headers) return result;
  for (const [key, value] of Object.entries(headers)) {
    if (value === undefined) continue;
    if (isSensitiveHeader(key, options?.extraHeaderNames)) {
      result[key] = REDACTION_MARKER;
    } else if (Array.isArray(value)) {
      result[key] = value.map((v) => redactStringSecrets(String(v)));
    } else {
      result[key] = redactStringSecrets(String(value));
    }
  }
  return result;
}

export function redactValue(
  value: unknown,
  options?: RedactionOptions,
  depth = 0,
  seen = new WeakSet<object>(),
): unknown {
  const maxDepth = options?.maxDepth ?? 16;
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') return redactStringSecrets(value);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'bigint') return value.toString();
  if (value instanceof Date) return value.toISOString();
  if (typeof value !== 'object') return String(value);

  if (depth >= maxDepth) return '[MAX_DEPTH]';
  if (seen.has(value)) return '[CIRCULAR]';
  seen.add(value);

  if (Array.isArray(value)) {
    return value.map((item) => redactValue(item, options, depth + 1, seen));
  }

  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactStringSecrets(value.message),
      stack: value.stack ? redactStringSecrets(value.stack) : undefined,
    };
  }

  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (isSensitiveKey(key, options?.extraFieldNames)) {
      out[key] = REDACTION_MARKER;
    } else {
      out[key] = redactValue(val, options, depth + 1, seen);
    }
  }
  return out;
}

export function redactQueryParams(
  params: Record<string, string | string[]> | URLSearchParams,
  options?: RedactionOptions,
): Record<string, string | string[]> {
  const result: Record<string, string | string[]> = {};
  if (params instanceof URLSearchParams) {
    for (const [k, v] of params.entries()) {
      const sanitized = isSensitiveKey(k, options?.extraFieldNames)
        ? REDACTION_MARKER
        : redactStringSecrets(v);
      const existing = result[k];
      if (existing === undefined) {
        result[k] = sanitized;
      } else if (Array.isArray(existing)) {
        existing.push(sanitized);
      } else {
        result[k] = [existing, sanitized];
      }
    }
    return result;
  }

  for (const [k, v] of Object.entries(params)) {
    if (isSensitiveKey(k, options?.extraFieldNames)) {
      result[k] = REDACTION_MARKER;
    } else if (Array.isArray(v)) {
      result[k] = v.map((item) => redactStringSecrets(item));
    } else {
      result[k] = redactStringSecrets(v);
    }
  }
  return result;
}

export function sanitizeUrl(rawUrl: string, options?: RedactionOptions): string {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.username) parsed.username = REDACTION_MARKER;
    if (parsed.password) parsed.password = REDACTION_MARKER;
    const redactedQuery = new URLSearchParams();
    for (const [k, v] of parsed.searchParams.entries()) {
      redactedQuery.append(
        k,
        isSensitiveKey(k, options?.extraFieldNames) ? REDACTION_MARKER : redactStringSecrets(v),
      );
    }
    parsed.search = redactedQuery.toString();
    return parsed.toString();
  } catch {
    // Handle relative URLs with query strings
    const qIdx = rawUrl.indexOf('?');
    if (qIdx === -1) return redactStringSecrets(rawUrl);
    const pathPart = rawUrl.slice(0, qIdx);
    const queryPart = rawUrl.slice(qIdx + 1);
    const params = new URLSearchParams(queryPart);
    const safe = new URLSearchParams();
    for (const [k, v] of params.entries()) {
      safe.append(
        k,
        isSensitiveKey(k, options?.extraFieldNames) ? REDACTION_MARKER : redactStringSecrets(v),
      );
    }
    const qs = safe.toString();
    return qs ? `${pathPart}?${qs}` : pathPart;
  }
}

export function shouldExcludePathFromBodyCapture(
  pathname: string,
  extraPatterns?: string[],
): boolean {
  if (EXCLUDED_BODY_CAPTURE_PATH_PATTERNS.some((rx) => rx.test(pathname))) {
    return true;
  }
  if (extraPatterns) {
    for (const pattern of extraPatterns) {
      const p = pattern.trim();
      if (!p) continue;
      if (p.endsWith('*')) {
        if (pathname.startsWith(p.slice(0, -1))) return true;
      } else if (pathname === p || pathname.startsWith(`${p}/`)) {
        return true;
      }
    }
  }
  return false;
}

export function redactBodyByContentType(
  rawBody: string,
  contentType: string | null | undefined,
  options?: RedactionOptions,
): { body: string | null; isRedacted: boolean; omittedReason?: string } {
  const ct = (contentType || '').toLowerCase();

  if (ct.includes('multipart/form-data')) {
    return {
      body: JSON.stringify({
        omitted: true,
        reason: 'Multipart binary/file payload omitted for safety; metadata only.',
        sizeBytes: Buffer.byteLength(rawBody, 'utf8'),
      }),
      isRedacted: true,
      omittedReason: 'multipart_omitted',
    };
  }

  if (
    ct.includes('application/octet-stream') ||
    ct.includes('image/') ||
    ct.includes('audio/') ||
    ct.includes('video/') ||
    ct.includes('application/pdf') ||
    ct.includes('application/zip')
  ) {
    return {
      body: null,
      isRedacted: false,
      omittedReason: 'binary_content',
    };
  }

  if (ct.includes('application/json') || ct.includes('+json')) {
    try {
      const parsed = JSON.parse(rawBody) as unknown;
      const redacted = redactValue(parsed, options);
      return {
        body: JSON.stringify(redacted),
        isRedacted: true,
      };
    } catch {
      // Never persist unsafe/truncated unparseable JSON that may contain raw secrets
      return {
        body: null,
        isRedacted: true,
        omittedReason: 'unparseable_json_omitted',
      };
    }
  }

  if (ct.includes('application/x-www-form-urlencoded')) {
    const params = new URLSearchParams(rawBody);
    const redacted = redactQueryParams(params, options);
    return {
      body: JSON.stringify(redacted),
      isRedacted: true,
    };
  }

  if (ct.startsWith('text/') || ct.includes('xml') || ct.includes('javascript') || !ct) {
    const sanitized = redactStringSecrets(rawBody);
    return {
      body: sanitized,
      isRedacted: sanitized !== rawBody,
    };
  }

  return {
    body: null,
    isRedacted: false,
    omittedReason: 'unsupported_content_type',
  };
}

const SENSITIVE_CF_ENDPOINT_PATTERNS = [
  /\/cfd_tunnel\/[^/]+\/token(?:\/|$|\?)/i,
  /\/oauth2?\/token(?:\/|$|\?)/i,
  /\/oauth2?\/revoke(?:\/|$|\?)/i,
  /\/credentials(?:\/|$|\?)/i,
  /\/tokens\/create(?:\/|$|\?)/i,
];

const SENSITIVE_CF_OPERATIONS = new Set([
  'tunnels.get_token',
  'tunnels.rotate_token',
  'tunnels.create',
  'e2e.get_token',
  'e2e.create_tunnel',
  'oauth.token_exchange',
  'oauth.token_refresh',
  'oauth.token_revoke',
]);

export function isSensitiveCloudflareEndpoint(endpoint: string, operation?: string): boolean {
  if (operation && SENSITIVE_CF_OPERATIONS.has(operation)) return true;
  return SENSITIVE_CF_ENDPOINT_PATTERNS.some((rx) => rx.test(endpoint));
}

/**
 * Endpoint-aware and operation-aware redaction for Cloudflare API payloads.
 * Crucially redacts raw string `result` values returned by connector token endpoints
 * (e.g. GET /accounts/:id/cfd_tunnel/:id/token -> { result: "<base64-token>" }).
 */
export function redactCloudflarePayload(
  value: unknown,
  endpoint: string,
  operation?: string,
  options?: RedactionOptions,
): unknown {
  if (value === null || value === undefined) return value;
  const sensitiveEndpoint = isSensitiveCloudflareEndpoint(endpoint, operation);

  if (sensitiveEndpoint && typeof value === 'string') {
    return REDACTION_MARKER;
  }

  if (sensitiveEndpoint && typeof value === 'object' && !Array.isArray(value)) {
    const obj = value as Record<string, unknown>;
    const copy: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      if (k === 'result' && typeof v === 'string' && v.length > 0) {
        copy[k] = REDACTION_MARKER;
      } else if (
        k === 'result' &&
        v &&
        typeof v === 'object' &&
        !Array.isArray(v)
      ) {
        const resObj = { ...(v as Record<string, unknown>) };
        for (const secretField of [
          'token',
          'tunnel_secret',
          'value',
          'secret',
          'client_secret',
          'access_token',
          'refresh_token',
          'id_token',
        ]) {
          if (secretField in resObj && resObj[secretField] !== null && resObj[secretField] !== undefined) {
            resObj[secretField] = REDACTION_MARKER;
          }
        }
        copy[k] = redactValue(resObj, options);
      } else if (isSensitiveKey(k, options?.extraFieldNames)) {
        copy[k] = REDACTION_MARKER;
      } else {
        copy[k] = redactValue(v, options);
      }
    }
    return copy;
  }

  return redactValue(value, options);
}
