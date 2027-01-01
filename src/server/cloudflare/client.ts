import crypto from 'node:crypto';
import { eq } from 'drizzle-orm';
import {
  CLOUDFLARE_API_BASE_URL,
  CLOUDFLARE_OAUTH_TOKEN_URL,
  DEFAULT_API_LOG_BODY_LIMIT_BYTES,
} from '@/config/constants';
import { ensureDatabaseReady } from '@/server/database/migrate';
import {
  apiRequestAttempts,
  apiRequestLogs,
  cloudflareConnections,
  cloudflareOauthClients,
} from '@/server/database/schema';
import { decryptSecret, encryptSecret } from '@/server/encryption/service';
import {
  isSensitiveCloudflareEndpoint,
  redactCloudflarePayload,
  redactHeaders,
  redactQueryParams,
  sanitizeUrl,
} from '@/server/security/redaction';

export interface CloudflareApiMessage {
  code: number;
  message: string;
}

export interface CloudflareApiResponse<T = unknown> {
  success: boolean;
  errors: CloudflareApiMessage[];
  messages: CloudflareApiMessage[];
  result: T;
  result_info?: {
    page?: number;
    per_page?: number;
    count?: number;
    total_count?: number;
    total_pages?: number;
    cursor?: string;
  };
}

export class CloudflareApiError extends Error {
  constructor(
    message: string,
    public readonly code: string,
    public readonly statusCode: number | null,
    public readonly cfErrors: CloudflareApiMessage[] = [],
    public readonly rayId: string | null = null,
    public readonly isRateLimited = false,
    public readonly apiRequestLogId?: string,
  ) {
    super(message);
    this.name = 'CloudflareApiError';
  }
}

export interface CloudflareRequestOptions {
  connectionId?: string;
  bearerTokenOverride?: string;
  userId?: string | null;
  cloudflareAccountId?: string | null;
  cloudflareZoneId?: string | null;
  backgroundJobId?: string | null;
  synchronizationRunId?: string | null;
  correlationId?: string | null;
  parentRequestId?: string | null;
  operation: string;
  resourceType?: string | null;
  resourceId?: string | null;
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  endpoint: string;
  query?: Record<string, string | number | boolean | undefined>;
  body?: unknown;
  timeoutMs?: number;
  maxRetries?: number;
  source?: 'web' | 'worker' | 'cli' | 'oauth' | 'sync';
  signal?: AbortSignal;
  baseUrlOverride?: string;
}

const refreshLocks = new Map<string, Promise<string>>();

function getBaseUrl(override?: string): string {
  return (override || process.env.CLOUDFLARE_API_BASE_URL || CLOUDFLARE_API_BASE_URL).replace(
    /\/+$/,
    '',
  );
}

const MAX_CF_RESPONSE_BYTES = 10 * 1024 * 1024; // 10 MiB safety cap

function serializeBoundedJson(
  value: unknown,
  endpoint: string,
  operation?: string,
  limit = DEFAULT_API_LOG_BODY_LIMIT_BYTES,
): {
  text: string | null;
  sizeBytes: number;
} {
  if (value === undefined || value === null) return { text: null, sizeBytes: 0 };
  const sanitized = redactCloudflarePayload(value, endpoint, operation);
  const str = typeof sanitized === 'string' ? sanitized : JSON.stringify(sanitized);
  const sizeBytes = Buffer.byteLength(str, 'utf8');
  if (sizeBytes <= limit) {
    return { text: str, sizeBytes };
  }
  return {
    text: JSON.stringify({
      truncated: true,
      originalSizeBytes: sizeBytes,
      limitBytes: limit,
      preview: str.slice(0, Math.min(2048, limit)),
    }),
    sizeBytes,
  };
}

async function readResponseTextBounded(
  response: Response,
  maxBytes = MAX_CF_RESPONSE_BYTES,
): Promise<{ text: string; sizeBytes: number; truncated: boolean }> {
  if (!response.body) {
    const text = await response.text();
    const sizeBytes = Buffer.byteLength(text, 'utf8');
    if (sizeBytes > maxBytes) {
      return { text: text.slice(0, maxBytes), sizeBytes, truncated: true };
    }
    return { text, sizeBytes, truncated: false };
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let truncated = false;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          truncated = true;
          await reader.cancel().catch(() => null);
          break;
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }
  return { text: Buffer.concat(chunks).toString('utf8'), sizeBytes: total, truncated };
}

function parseRetryAfterMs(headerVal: string | null): number | null {
  if (!headerVal) return null;
  const trimmed = headerVal.trim();
  if (/^\d+$/.test(trimmed)) {
    return Math.min(Number(trimmed) * 1000, 30_000);
  }
  const parsedDate = Date.parse(trimmed);
  if (!Number.isNaN(parsedDate)) {
    return Math.max(0, Math.min(parsedDate - Date.now(), 30_000));
  }
  return null;
}

function headersToRecord(headers: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  headers.forEach((v, k) => {
    out[k] = v;
  });
  return out;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(new DOMException('Aborted', 'AbortError'));
      },
      { once: true },
    );
  });
}

/**
 * Marks only STALE pending API logs as interrupted so a restarting worker never
 * clobbers active in-flight Cloudflare requests owned by connect-web.
 */
export function recoverInterruptedApiLogs(staleAfterMs = 120_000): number {
  const { db, sqlite } = ensureDatabaseReady();
  const cutoffIso = new Date(Date.now() - staleAfterMs).toISOString();
  const now = new Date().toISOString();
  const res = sqlite
    .prepare(
      `UPDATE api_request_logs
       SET status = 'interrupted',
           error_code = 'PROCESS_RESTARTED',
           error_message = 'Process terminated before outbound API request completed.',
           completed_at = ?,
           updated_at = ?
       WHERE status = 'pending' AND started_at < ?`,
    )
    .run(now, now, cutoffIso);
  void db;
  return res.changes;
}

/**
 * Safely scrubs any historically stored plaintext Cloudflare connector/OAuth tokens
 * from api_request_logs without altering unrelated logs or revoking credentials.
 */
export function scrubLeakedApiRequestLogs(): number {
  const { db } = ensureDatabaseReady();
  const rows = db
    .select({
      id: apiRequestLogs.id,
      endpoint: apiRequestLogs.endpoint,
      operation: apiRequestLogs.operation,
      sanitizedResponseBody: apiRequestLogs.sanitizedResponseBody,
    })
    .from(apiRequestLogs)
    .all();

  let scrubbed = 0;
  for (const row of rows) {
    if (!row.sanitizedResponseBody) continue;
    if (!isSensitiveCloudflareEndpoint(row.endpoint, row.operation)) continue;
    try {
      const parsed = JSON.parse(row.sanitizedResponseBody) as unknown;
      const cleaned = JSON.stringify(redactCloudflarePayload(parsed, row.endpoint, row.operation));
      if (cleaned !== row.sanitizedResponseBody) {
        db.update(apiRequestLogs)
          .set({ sanitizedResponseBody: cleaned, updatedAt: new Date().toISOString() })
          .where(eq(apiRequestLogs.id, row.id))
          .run();
        scrubbed++;
      }
    } catch {
      db.update(apiRequestLogs)
        .set({ sanitizedResponseBody: '[REDACTED]', updatedAt: new Date().toISOString() })
        .where(eq(apiRequestLogs.id, row.id))
        .run();
      scrubbed++;
    }
  }
  return scrubbed;
}

export async function refreshOAuthConnectionToken(connectionId: string): Promise<string> {
  const existing = refreshLocks.get(connectionId);
  if (existing) return existing;

  const task = (async () => {
    const { db } = ensureDatabaseReady();
    const conn = db
      .select()
      .from(cloudflareConnections)
      .where(eq(cloudflareConnections.id, connectionId))
      .get();

    if (!conn || conn.authMethod !== 'oauth' || !conn.encryptedRefreshToken || !conn.oauthClientId) {
      throw new CloudflareApiError(
        'OAuth connection cannot be refreshed; reauthorization is required.',
        'OAUTH_REFRESH_UNAVAILABLE',
        401,
      );
    }

    const client = db
      .select()
      .from(cloudflareOauthClients)
      .where(eq(cloudflareOauthClients.id, conn.oauthClientId))
      .get();

    if (!client) {
      throw new CloudflareApiError('Associated OAuth client configuration not found.', 'OAUTH_CLIENT_MISSING', 400);
    }

    const refreshToken = decryptSecret(conn.encryptedRefreshToken, {
      aad: `cloudflare_connections:${conn.id}:refresh`,
    });

    const form = new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: client.clientId,
      refresh_token: refreshToken,
    });

    if (client.encryptedClientSecret) {
      const secret = decryptSecret(client.encryptedClientSecret, {
        aad: `cloudflare_oauth_clients:${client.id}:secret`,
      });
      form.set('client_secret', secret);
    }

    const tokenUrl = client.tokenUrl || CLOUDFLARE_OAUTH_TOKEN_URL;
    const logId = crypto.randomUUID();
    const requestId = crypto.randomUUID();
    const startedAt = new Date().toISOString();
    const t0 = Date.now();

    db.insert(apiRequestLogs)
      .values({
        id: logId,
        requestId,
        connectionId: conn.id,
        provider: 'cloudflare',
        operation: 'oauth.token_refresh',
        resourceType: 'oauth_token',
        method: 'POST',
        baseUrl: new URL(tokenUrl).origin,
        endpoint: new URL(tokenUrl).pathname,
        sanitizedRequestUrl: sanitizeUrl(tokenUrl),
        sanitizedRequestHeaders: JSON.stringify(
          redactHeaders({ 'content-type': 'application/x-www-form-urlencoded' }),
        ),
        sanitizedRequestBody: JSON.stringify({
          grant_type: 'refresh_token',
          client_id: client.clientId,
          refresh_token: '[REDACTED]',
        }),
        status: 'pending',
        source: 'oauth',
        startedAt,
      })
      .run();

    const response = await fetch(tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
      signal: AbortSignal.timeout(15000),
    });

    const durationMs = Date.now() - t0;
    const rawText = await response.text();
    let parsed: {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      scope?: string;
      error?: string;
      error_description?: string;
    } = {};
    try {
      parsed = JSON.parse(rawText) as typeof parsed;
    } catch {
      // handled below
    }

    const attemptId = crypto.randomUUID();
    db.insert(apiRequestAttempts)
      .values({
        id: attemptId,
        apiRequestLogId: logId,
        attemptNumber: 1,
        responseStatus: response.status,
        durationMs,
        startedAt,
        completedAt: new Date().toISOString(),
        errorCode: response.ok ? null : parsed.error || `HTTP_${response.status}`,
        errorMessage: response.ok ? null : parsed.error_description || 'Token refresh failed',
      })
      .run();

    if (!response.ok || !parsed.access_token) {
      db.update(apiRequestLogs)
        .set({
          responseStatus: response.status,
          sanitizedResponseBody: serializeBoundedJson(parsed, new URL(tokenUrl).pathname, 'oauth.token_refresh').text,
          durationMs,
          attemptCount: 1,
          status: 'failed',
          errorCode: parsed.error || `HTTP_${response.status}`,
          errorMessage: parsed.error_description || 'OAuth token refresh failed',
          completedAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        })
        .where(eq(apiRequestLogs.id, logId))
        .run();

      db.update(cloudflareConnections)
        .set({
          status: 'expired',
          lastError: parsed.error_description || 'OAuth token refresh failed; please reauthorize.',
          updatedAt: new Date().toISOString(),
        })
        .where(eq(cloudflareConnections.id, conn.id))
        .run();

      throw new CloudflareApiError(
        parsed.error_description || 'OAuth token refresh failed; please reauthorize.',
        'OAUTH_REFRESH_FAILED',
        response.status,
      );
    }

    const newExpiresAt = parsed.expires_in
      ? new Date(Date.now() + parsed.expires_in * 1000).toISOString()
      : null;

    db.update(cloudflareConnections)
      .set({
        encryptedAccessToken: encryptSecret(parsed.access_token, {
          aad: `cloudflare_connections:${conn.id}:access`,
        }),
        ...(parsed.refresh_token
          ? {
              encryptedRefreshToken: encryptSecret(parsed.refresh_token, {
                aad: `cloudflare_connections:${conn.id}:refresh`,
              }),
            }
          : {}),
        tokenExpiresAt: newExpiresAt,
        status: 'active',
        lastError: null,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(cloudflareConnections.id, conn.id))
      .run();

    db.update(apiRequestLogs)
      .set({
        responseStatus: response.status,
        sanitizedResponseBody: JSON.stringify({
          token_type: 'bearer',
          expires_in: parsed.expires_in,
          access_token: '[REDACTED]',
          refresh_token: parsed.refresh_token ? '[REDACTED]' : undefined,
        }),
        durationMs,
        attemptCount: 1,
        status: 'success',
        completedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      })
      .where(eq(apiRequestLogs.id, logId))
      .run();

    return parsed.access_token;
  })();

  refreshLocks.set(connectionId, task);
  try {
    return await task;
  } finally {
    refreshLocks.delete(connectionId);
  }
}

async function resolveBearerToken(connectionId: string): Promise<string> {
  const { db } = ensureDatabaseReady();
  const conn = db
    .select()
    .from(cloudflareConnections)
    .where(eq(cloudflareConnections.id, connectionId))
    .get();

  if (!conn) {
    throw new CloudflareApiError('Cloudflare connection not found.', 'CONNECTION_NOT_FOUND', 404);
  }

  if (conn.authMethod === 'api_token') {
    if (!conn.encryptedApiToken) {
      throw new CloudflareApiError('API token missing for this connection.', 'TOKEN_MISSING', 401);
    }
    return decryptSecret(conn.encryptedApiToken, {
      aad: `cloudflare_connections:${conn.id}:api_token`,
    });
  }

  // OAuth: refresh automatically if expiring within 2 minutes
  if (conn.tokenExpiresAt) {
    const expiresMs = new Date(conn.tokenExpiresAt).getTime();
    if (!Number.isNaN(expiresMs) && expiresMs - Date.now() < 120_000) {
      return refreshOAuthConnectionToken(conn.id);
    }
  }

  if (!conn.encryptedAccessToken) {
    return refreshOAuthConnectionToken(conn.id);
  }

  return decryptSecret(conn.encryptedAccessToken, {
    aad: `cloudflare_connections:${conn.id}:access`,
  });
}

export async function cloudflareRequest<T = unknown>(
  options: CloudflareRequestOptions,
): Promise<CloudflareApiResponse<T>> {
  const { db } = ensureDatabaseReady();
  const method = options.method ?? 'GET';
  const baseUrl = getBaseUrl(options.baseUrlOverride);
  const endpoint = options.endpoint.startsWith('/') ? options.endpoint : `/${options.endpoint}`;
  const timeoutMs = options.timeoutMs ?? 20_000;
  const isIdempotent = method === 'GET' || method === 'PUT' || method === 'DELETE';
  const maxRetries = options.maxRetries ?? (isIdempotent ? 2 : 0);

  const url = new URL(`${baseUrl}${endpoint}`);
  const queryRecord: Record<string, string> = {};
  if (options.query) {
    for (const [k, v] of Object.entries(options.query)) {
      if (v !== undefined) {
        url.searchParams.set(k, String(v));
        queryRecord[k] = String(v);
      }
    }
  }

  const requestId = crypto.randomUUID();
  const logId = crypto.randomUUID();
  const startedAtIso = new Date().toISOString();
  const reqStartMs = Date.now();

  const serializedReqBody =
    options.body !== undefined
      ? serializeBoundedJson(options.body, endpoint, options.operation)
      : { text: null, sizeBytes: 0 };

  db.insert(apiRequestLogs)
    .values({
      id: logId,
      requestId,
      correlationId: options.correlationId ?? requestId,
      parentRequestId: options.parentRequestId ?? null,
      userId: options.userId ?? null,
      connectionId: options.connectionId ?? null,
      cloudflareAccountId: options.cloudflareAccountId ?? null,
      cloudflareZoneId: options.cloudflareZoneId ?? null,
      backgroundJobId: options.backgroundJobId ?? null,
      synchronizationRunId: options.synchronizationRunId ?? null,
      provider: 'cloudflare',
      operation: options.operation,
      resourceType: options.resourceType ?? null,
      resourceId: options.resourceId ?? null,
      method,
      baseUrl,
      endpoint,
      sanitizedRequestUrl: sanitizeUrl(url.toString()),
      sanitizedRequestHeaders: JSON.stringify({ Accept: 'application/json', 'X-Request-Id': requestId }),
      sanitizedRequestQuery:
        Object.keys(queryRecord).length > 0 ? JSON.stringify(redactQueryParams(queryRecord)) : null,
      sanitizedRequestBody: serializedReqBody.text,
      requestSizeBytes: serializedReqBody.sizeBytes,
      status: 'pending',
      source: options.source ?? 'web',
      startedAt: startedAtIso,
    })
    .run();

  let bearerToken: string;
  try {
    if (options.bearerTokenOverride) {
      bearerToken = options.bearerTokenOverride;
    } else if (options.connectionId) {
      bearerToken = await resolveBearerToken(options.connectionId);
    } else {
      throw new CloudflareApiError('Missing Cloudflare credentials for request.', 'AUTH_MISSING', 401);
    }
  } catch (credErr) {
    const errCode = credErr instanceof CloudflareApiError ? credErr.code : 'CREDENTIAL_RESOLUTION_FAILED';
    const errMsg = (credErr as Error).message || 'Failed to resolve Cloudflare credentials.';
    db.update(apiRequestLogs)
      .set({
        status: 'failed',
        errorCode: errCode,
        errorMessage: errMsg,
        durationMs: Date.now() - reqStartMs,
        completedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      })
      .where(eq(apiRequestLogs.id, logId))
      .run();
    throw credErr;
  }

  const outgoingHeaders: Record<string, string> = {
    Authorization: `Bearer ${bearerToken}`,
    Accept: 'application/json',
    'X-Request-Id': requestId,
  };
  if (options.body !== undefined) {
    outgoingHeaders['Content-Type'] = 'application/json';
  }

  db.update(apiRequestLogs)
    .set({
      sanitizedRequestHeaders: JSON.stringify(redactHeaders(outgoingHeaders)),
      updatedAt: new Date().toISOString(),
    })
    .where(eq(apiRequestLogs.id, logId))
    .run();

  let lastError: CloudflareApiError | null = null;
  let attemptsExecuted = 0;

  for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
    attemptsExecuted = attempt;
    const attemptId = crypto.randomUUID();
    const attemptStartIso = new Date().toISOString();
    const attemptStartMs = Date.now();

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const onExternalAbort = () => controller.abort();
    options.signal?.addEventListener('abort', onExternalAbort, { once: true });

    try {
      const response = await fetch(url.toString(), {
        method,
        headers: outgoingHeaders,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        signal: controller.signal,
      });

      const attemptDuration = Date.now() - attemptStartMs;
      const respHeaders = headersToRecord(response.headers);
      const rayId = response.headers.get('cf-ray');
      const retryAfter = response.headers.get('retry-after');
      const boundedBody = await readResponseTextBounded(response);
      const rawText = boundedBody.text;
      const respSizeBytes = boundedBody.sizeBytes;

      let parsed: CloudflareApiResponse<T> | null = null;
      if (!boundedBody.truncated) {
        try {
          parsed = JSON.parse(rawText) as CloudflareApiResponse<T>;
        } catch {
          parsed = null;
        }
      }

      const isRateLimited = response.status === 429;
      const rateLimitMeta = {
        retryAfter: retryAfter ?? null,
        ratelimitRemaining: response.headers.get('x-ratelimit-remaining'),
        ratelimitLimit: response.headers.get('x-ratelimit-limit'),
      };

      const shouldRetry =
        attempt <= maxRetries &&
        isIdempotent &&
        (isRateLimited || response.status === 502 || response.status === 503 || response.status === 504);

      const retryDelayMs = shouldRetry
        ? parseRetryAfterMs(retryAfter) ??
          Math.min(500 * 2 ** (attempt - 1) + Math.floor(Math.random() * 200), 8000)
        : null;

      db.insert(apiRequestAttempts)
        .values({
          id: attemptId,
          apiRequestLogId: logId,
          attemptNumber: attempt,
          sanitizedRequestMetadata: JSON.stringify({ method, endpoint }),
          responseStatus: response.status,
          sanitizedResponseMetadata: JSON.stringify({
            rayId,
            sizeBytes: respSizeBytes,
            headers: redactHeaders(respHeaders),
          }),
          durationMs: attemptDuration,
          retryReason: shouldRetry ? (isRateLimited ? 'rate_limited' : `http_${response.status}`) : null,
          retryDelayMs,
          errorCode: response.ok ? null : `HTTP_${response.status}`,
          errorMessage: response.ok ? null : parsed?.errors?.[0]?.message || response.statusText,
          startedAt: attemptStartIso,
          completedAt: new Date().toISOString(),
        })
        .run();

      if (shouldRetry && retryDelayMs !== null) {
        await sleep(retryDelayMs, options.signal);
        continue;
      }

      const totalDuration = Date.now() - reqStartMs;
      const serializedRespBody = serializeBoundedJson(parsed ?? rawText, endpoint, options.operation);

      if (!response.ok || (parsed && parsed.success === false)) {
        const cfErrors = parsed?.errors ?? [];
        const errCode = cfErrors[0]?.code ? `CF_${cfErrors[0].code}` : `HTTP_${response.status}`;
        const errMsg = cfErrors[0]?.message || `Cloudflare API returned HTTP ${response.status}.`;
        const finalStatus = isRateLimited ? 'rate_limited' : 'failed';

        db.update(apiRequestLogs)
          .set({
            responseStatus: response.status,
            sanitizedResponseHeaders: JSON.stringify(redactHeaders(respHeaders)),
            sanitizedResponseBody: serializedRespBody.text,
            responseSizeBytes: respSizeBytes,
            durationMs: totalDuration,
            attemptCount: attemptsExecuted,
            status: finalStatus,
            isRateLimited,
            errorCode: errCode,
            errorMessage: errMsg,
            cloudflareErrors: JSON.stringify(cfErrors),
            cloudflareMessages: JSON.stringify(parsed?.messages ?? []),
            cloudflareRayId: rayId,
            rateLimitMetadata: JSON.stringify(rateLimitMeta),
            completedAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          })
          .where(eq(apiRequestLogs.id, logId))
          .run();

        throw new CloudflareApiError(
          errMsg,
          errCode,
          response.status,
          cfErrors,
          rayId,
          isRateLimited,
          logId,
        );
      }

      db.update(apiRequestLogs)
        .set({
          responseStatus: response.status,
          sanitizedResponseHeaders: JSON.stringify(redactHeaders(respHeaders)),
          sanitizedResponseBody: serializedRespBody.text,
          responseSizeBytes: respSizeBytes,
          durationMs: totalDuration,
          attemptCount: attemptsExecuted,
          status: 'success',
          isRateLimited: false,
          cloudflareMessages: JSON.stringify(parsed?.messages ?? []),
          cloudflareRayId: rayId,
          rateLimitMetadata: JSON.stringify(rateLimitMeta),
          completedAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        })
        .where(eq(apiRequestLogs.id, logId))
        .run();

      // Strictly validate Cloudflare response envelope; never treat malformed/truncated responses as empty success
      const hasValidEnvelope =
        parsed !== null &&
        typeof parsed === 'object' &&
        !Array.isArray(parsed) &&
        typeof parsed.success === 'boolean';

      if (response.ok && (boundedBody.truncated || !hasValidEnvelope)) {
        const errCode = boundedBody.truncated ? 'RESPONSE_TRUNCATED' : 'MALFORMED_RESPONSE';
        const errMsg = boundedBody.truncated
          ? 'Cloudflare API response exceeded the safety size limit and was truncated.'
          : 'Cloudflare API returned a malformed or unexpected response envelope.';
        db.update(apiRequestLogs)
          .set({
            responseStatus: response.status,
            sanitizedResponseHeaders: JSON.stringify(redactHeaders(respHeaders)),
            sanitizedResponseBody: serializedRespBody.text,
            responseSizeBytes: respSizeBytes,
            durationMs: totalDuration,
            attemptCount: attemptsExecuted,
            status: 'failed',
            errorCode: errCode,
            errorMessage: errMsg,
            cloudflareRayId: rayId,
            completedAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          })
          .where(eq(apiRequestLogs.id, logId))
          .run();
        throw new CloudflareApiError(errMsg, errCode, response.status, [], rayId, false, logId);
      }

      return parsed!;
    } catch (err) {
      if (err instanceof CloudflareApiError) {
        throw err;
      }

      const attemptDuration = Date.now() - attemptStartMs;
      const isTimeout = err instanceof DOMException && err.name === 'AbortError' && !options.signal?.aborted;
      const isCancelled = Boolean(options.signal?.aborted);
      const errMsg = isTimeout
        ? `Request timed out after ${timeoutMs}ms`
        : isCancelled
          ? 'Request cancelled by caller'
          : (err as Error).message || 'Network error';
      const errCode = isTimeout ? 'TIMEOUT' : isCancelled ? 'CANCELLED' : 'NETWORK_ERROR';

      const shouldRetry = !isCancelled && isIdempotent && attempt <= maxRetries;
      const retryDelayMs = shouldRetry ? Math.min(500 * 2 ** (attempt - 1), 5000) : null;

      db.insert(apiRequestAttempts)
        .values({
          id: attemptId,
          apiRequestLogId: logId,
          attemptNumber: attempt,
          sanitizedRequestMetadata: JSON.stringify({ method, endpoint }),
          durationMs: attemptDuration,
          retryReason: shouldRetry ? errCode.toLowerCase() : null,
          retryDelayMs,
          errorCode: errCode,
          errorMessage: errMsg,
          startedAt: attemptStartIso,
          completedAt: new Date().toISOString(),
        })
        .run();

      lastError = new CloudflareApiError(errMsg, errCode, null, [], null, false, logId);

      if (shouldRetry && retryDelayMs !== null) {
        await sleep(retryDelayMs, options.signal);
        continue;
      }

      db.update(apiRequestLogs)
        .set({
          durationMs: Date.now() - reqStartMs,
          attemptCount: attemptsExecuted,
          status: isTimeout ? 'timeout' : isCancelled ? 'cancelled' : 'failed',
          errorCode: errCode,
          errorMessage: errMsg,
          completedAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        })
        .where(eq(apiRequestLogs.id, logId))
        .run();

      throw lastError;
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onExternalAbort);
    }
  }

  throw lastError ?? new CloudflareApiError('Request failed', 'UNKNOWN', null, [], null, false, logId);
}

/**
 * Fetches all pages for a paginated Cloudflare list endpoint.
 */
export async function cloudflarePaginatedGet<T>(
  options: Omit<CloudflareRequestOptions, 'method'>,
  perPage = 100,
  maxPages = 25,
): Promise<T[]> {
  const all: T[] = [];
  for (let page = 1; page <= maxPages; page++) {
    const res = await cloudflareRequest<T[]>({
      ...options,
      method: 'GET',
      query: { ...options.query, page, per_page: perPage },
    });
    if (!Array.isArray(res.result)) {
      throw new CloudflareApiError(
        `Expected an array result from ${options.endpoint}, received ${typeof res.result}.`,
        'INVALID_LIST_RESPONSE',
        200,
      );
    }
    const batch = res.result;
    all.push(...batch);
    const totalPages = res.result_info?.total_pages;
    if (totalPages !== undefined && page >= totalPages) break;
    if (batch.length < perPage && totalPages === undefined) break;
  }
  return all;
}
