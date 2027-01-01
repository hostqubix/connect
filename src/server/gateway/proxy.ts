import crypto from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { eq } from 'drizzle-orm';
import { DEFAULT_GATEWAY_PORT, DEFAULT_HOST } from '@/config/constants';
import { ensureDatabaseReady } from '@/server/database/migrate';
import {
  endpointProtectionRules,
  gatewayInstances,
  gatewayRoutes,
  temporaryAccessLinks,
  trafficRequests,
  webhookEndpoints,
  webhookEvents,
  webhookForwardingRules,
} from '@/server/database/schema';
import { constantTimeEqual, decryptSecret, sha256Hex } from '@/server/encryption/service';
import { verifyPassword } from '@/server/auth/password';
import {
  redactBodyByContentType,
  redactHeaders,
  redactQueryParams,
  sanitizeUrl,
} from '@/server/security/redaction';
import {
  getEffectiveCapturePolicy,
  shouldCaptureBody,
  storeEncryptedTrafficPayload,
} from '@/server/traffic/capture';
import { isPrivateIp } from '@/server/security/validation';

export interface GatewayServerHandle {
  server: http.Server;
  host: string;
  port: number;
  close: () => Promise<void>;
  getStats: () => {
    activeConnections: number;
    totalRequests: number;
    droppedLogs: number;
  };
}

interface TrafficLogItem {
  id: string;
  requestId: string;
  correlationId: string;
  route: typeof gatewayRoutes.$inferSelect | null;
  method: string;
  protocol: string;
  httpVersion: string;
  hostname: string;
  path: string;
  sanitizedUrl: string;
  sanitizedQuery: string | null;
  sanitizedRequestHeaders: string;
  requestContentType: string | null;
  requestSizeBytes: number;
  reqBodyBuffer: Buffer | null;
  reqBodyTruncated: boolean;
  responseStatus: number | null;
  sanitizedResponseHeaders: string | null;
  responseContentType: string | null;
  responseSizeBytes: number;
  respBodyBuffer: Buffer | null;
  respBodyTruncated: boolean;
  clientIpMetadata: string | null;
  userAgent: string | null;
  sanitizedReferrer: string | null;
  cloudflareRayId: string | null;
  cloudflareCountry: string | null;
  originUrl: string | null;
  originStatus: number | null;
  timeToFirstByteMs: number | null;
  totalDurationMs: number;
  status: 'completed' | 'failed' | 'timeout' | 'aborted' | 'rejected';
  errorCode: string | null;
  errorMessage: string | null;
  receivedAt: string;
  completedAt: string;
  captureReqBody: boolean;
  captureRespBody: boolean;
  maxReqBytes: number;
  maxRespBytes: number;
  extraFieldNames: string[];
  retentionDays: number;
}

const MAX_LOG_QUEUE_SIZE = 2000;
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

function matchRoute(
  routes: Array<typeof gatewayRoutes.$inferSelect>,
  reqHost: string,
  reqPath: string,
): typeof gatewayRoutes.$inferSelect | null {
  const hostOnly = (reqHost.split(':')[0] || '').toLowerCase().trim();
  const candidates = routes
    .filter((r) => r.enabled)
    .sort((a, b) => a.routePriority - b.routePriority || b.pathPattern.length - a.pathPattern.length);

  for (const r of candidates) {
    const patternHost = r.publicHostname.toLowerCase().trim();
    const hostMatch =
      patternHost === hostOnly ||
      (patternHost.startsWith('*.') && hostOnly.endsWith(patternHost.slice(1)));
    if (!hostMatch) continue;
    if (r.pathPattern === '/' || r.pathPattern === '' || reqPath.startsWith(r.pathPattern)) {
      return r;
    }
  }
  return null;
}

function anonymizeIp(ip: string | null): string | null {
  if (!ip) return null;
  if (net.isIPv4(ip)) {
    const parts = ip.split('.');
    parts[3] = '0';
    return parts.join('.');
  }
  if (net.isIPv6(ip)) {
    return `${ip.split(':').slice(0, 3).join(':')}::`;
  }
  return ip;
}

function verifyWebhookSignature(
  provider: string | null,
  headerValue: string | undefined,
  secret: string,
  rawBody: Buffer,
): boolean {
  if (!provider || provider === 'none') return true;
  if (!headerValue) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  if (provider === 'github') {
    const candidate = headerValue.replace(/^sha256=/, '');
    return constantTimeEqual(candidate, expected);
  }
  if (provider === 'stripe') {
    const parts = Object.fromEntries(
      headerValue.split(',').map((p) => {
        const [k, v] = p.split('=');
        return [k?.trim() ?? '', v?.trim() ?? ''];
      }),
    );
    if (!parts.t || !parts.v1) return false;
    const signed = `${parts.t}.${rawBody.toString('utf8')}`;
    const stripeExpected = crypto.createHmac('sha256', secret).update(signed).digest('hex');
    return constantTimeEqual(parts.v1, stripeExpected);
  }
  return constantTimeEqual(headerValue, expected);
}

function headersObjToSimple(
  headers: http.IncomingHttpHeaders,
): Record<string, string | string[] | undefined> {
  return headers;
}

function stripHopByHop(headers: http.OutgoingHttpHeaders): http.OutgoingHttpHeaders {
  const result: http.OutgoingHttpHeaders = { ...headers };
  const hopByHop = [
    'connection',
    'keep-alive',
    'proxy-authenticate',
    'proxy-authorization',
    'te',
    'trailer',
    'transfer-encoding',
  ];
  for (const h of hopByHop) {
    delete result[h];
  }
  return result;
}

export function createGatewayServer(options: {
  host?: string;
  port?: number;
  instanceId?: string;
  enableDbHeartbeat?: boolean;
} = {}): GatewayServerHandle {
  const host = options.host || process.env.HOSTQUBIX_HOST || DEFAULT_HOST;
  const port = options.port ?? Number(process.env.HOSTQUBIX_GATEWAY_PORT || DEFAULT_GATEWAY_PORT);
  const instanceId = options.instanceId || 'gateway_primary';

  let activeConnections = 0;
  let totalRequests = 0;
  let droppedLogs = 0;
  const logQueue: TrafficLogItem[] = [];
  let flushing = false;
  let routeCache: Array<typeof gatewayRoutes.$inferSelect> = [];
  let routeCacheTime = 0;

  function loadRoutesCached(): Array<typeof gatewayRoutes.$inferSelect> {
    const now = Date.now();
    if (now - routeCacheTime > 1500) {
      try {
        const { db } = ensureDatabaseReady();
        routeCache = db.select().from(gatewayRoutes).where(eq(gatewayRoutes.enabled, true)).all();
        routeCacheTime = now;
      } catch {
        // retain previous cache on transient DB lock
      }
    }
    return routeCache;
  }

  function enqueueLog(item: TrafficLogItem): void {
    if (logQueue.length >= MAX_LOG_QUEUE_SIZE) {
      droppedLogs += 1;
      return;
    }
    logQueue.push(item);
    if (!flushing) {
      setImmediate(flushLogs);
    }
  }

  function flushLogs(): void {
    if (flushing || logQueue.length === 0) return;
    flushing = true;
    try {
      const batch = logQueue.splice(0, 50);
      const { db } = ensureDatabaseReady();
      for (const item of batch) {
        try {
          db.insert(trafficRequests)
            .values({
              id: item.id,
              requestId: item.requestId,
              correlationId: item.correlationId,
              cloudflareAccountId: item.route?.cloudflareAccountId ?? null,
              tunnelId: item.route?.tunnelId ?? null,
              hostnameId: item.route?.hostnameId ?? null,
              projectId: item.route?.projectId ?? null,
              gatewayRouteId: item.route?.id ?? null,
              gatewayInstanceId: instanceId,
              method: item.method,
              protocol: item.protocol,
              httpVersion: item.httpVersion,
              hostname: item.hostname,
              path: item.path,
              sanitizedUrl: item.sanitizedUrl,
              sanitizedQuery: item.sanitizedQuery,
              sanitizedRequestHeaders: item.sanitizedRequestHeaders,
              requestContentType: item.requestContentType,
              requestSizeBytes: item.requestSizeBytes,
              requestBodyCaptured: false,
              requestBodyTruncated: item.reqBodyTruncated,
              responseStatus: item.responseStatus,
              sanitizedResponseHeaders: item.sanitizedResponseHeaders,
              responseContentType: item.responseContentType,
              responseSizeBytes: item.responseSizeBytes,
              responseBodyCaptured: false,
              responseBodyTruncated: item.respBodyTruncated,
              clientIpMetadata: item.clientIpMetadata,
              userAgent: item.userAgent,
              sanitizedReferrer: item.sanitizedReferrer,
              cloudflareRayId: item.cloudflareRayId,
              cloudflareCountry: item.cloudflareCountry,
              originUrl: item.originUrl,
              originStatus: item.originStatus,
              timeToFirstByteMs: item.timeToFirstByteMs,
              totalDurationMs: item.totalDurationMs,
              status: item.status,
              errorCode: item.errorCode,
              errorMessage: item.errorMessage,
              receivedAt: item.receivedAt,
              completedAt: item.completedAt,
            })
            .run();

          if (item.captureReqBody && item.reqBodyBuffer && item.reqBodyBuffer.length > 0) {
            const stored = storeEncryptedTrafficPayload({
              trafficRequestId: item.id,
              payloadType: 'request',
              rawBuffer: item.reqBodyBuffer,
              originalSizeBytes: item.requestSizeBytes,
              contentType: item.requestContentType,
              contentEncoding: null,
              maxBytes: item.maxReqBytes,
              extraFieldNames: item.extraFieldNames,
              retentionDays: item.retentionDays,
            });
            db.update(trafficRequests)
              .set({
                requestBodyReference: stored.payloadId,
                requestBodyCaptured: stored.captured,
                requestBodyTruncated: stored.truncated,
              })
              .where(eq(trafficRequests.id, item.id))
              .run();
          }

          if (item.captureRespBody && item.respBodyBuffer && item.respBodyBuffer.length > 0) {
            const stored = storeEncryptedTrafficPayload({
              trafficRequestId: item.id,
              payloadType: 'response',
              rawBuffer: item.respBodyBuffer,
              originalSizeBytes: item.responseSizeBytes,
              contentType: item.responseContentType,
              contentEncoding: null,
              maxBytes: item.maxRespBytes,
              extraFieldNames: item.extraFieldNames,
              retentionDays: item.retentionDays,
            });
            db.update(trafficRequests)
              .set({
                responseBodyReference: stored.payloadId,
                responseBodyCaptured: stored.captured,
                responseBodyTruncated: stored.truncated,
              })
              .where(eq(trafficRequests.id, item.id))
              .run();
          }
        } catch {
          droppedLogs += 1;
        }
      }
    } finally {
      flushing = false;
      if (logQueue.length > 0) {
        setTimeout(flushLogs, 25);
      }
    }
  }

  async function checkEndpointProtection(
    hostname: string,
    req: http.IncomingMessage,
    parsedUrl: URL,
    clientIp: string,
  ): Promise<{ allowed: true } | { allowed: false; status: number; message: string; headers?: Record<string, string> }> {
    const { db } = ensureDatabaseReady();
    const rules = db
      .select()
      .from(endpointProtectionRules)
      .where(eq(endpointProtectionRules.publicHostname, hostname))
      .all()
      .filter((r) => r.enabled && (!r.expiresAt || new Date(r.expiresAt).getTime() > Date.now()));

    if (rules.length === 0) return { allowed: true };

    for (const rule of rules) {
      if (rule.protectionType === 'rate_limit' && rule.rateLimitPerMinute) {
        const key = `${hostname}:${clientIp}`;
        const now = Date.now();
        const entry = rateBuckets.get(key);
        if (!entry || entry.resetAt <= now) {
          rateBuckets.set(key, { count: 1, resetAt: now + 60_000 });
        } else {
          entry.count += 1;
          if (entry.count > rule.rateLimitPerMinute) {
            return { allowed: false, status: 429, message: 'Rate limit exceeded.' };
          }
        }
      } else if (rule.protectionType === 'ip_allowlist') {
        const allowedIps = JSON.parse(rule.ipAllowlistJson || '[]') as string[];
        if (allowedIps.length > 0 && !allowedIps.includes(clientIp)) {
          return { allowed: false, status: 403, message: 'Client IP is not allowed.' };
        }
      } else if (rule.protectionType === 'basic_auth' && rule.username && rule.passwordHash) {
        const auth = req.headers.authorization || '';
        if (!auth.startsWith('Basic ')) {
          return {
            allowed: false,
            status: 401,
            message: 'Authentication required.',
            headers: { 'WWW-Authenticate': 'Basic realm="HostQubix Protected Endpoint"' },
          };
        }
        const decoded = Buffer.from(auth.slice(6), 'base64').toString('utf8');
        const colonIdx = decoded.indexOf(':');
        const user = colonIdx >= 0 ? decoded.slice(0, colonIdx) : '';
        const pass = colonIdx >= 0 ? decoded.slice(colonIdx + 1) : '';
        const valid =
          constantTimeEqual(user, rule.username) && (await verifyPassword(rule.passwordHash, pass));
        if (!valid) {
          return {
            allowed: false,
            status: 401,
            message: 'Invalid credentials.',
            headers: { 'WWW-Authenticate': 'Basic realm="HostQubix Protected Endpoint"' },
          };
        }
      } else if (rule.protectionType === 'signed_link') {
        const token = parsedUrl.searchParams.get('hqx_token');
        if (!token) {
          return { allowed: false, status: 403, message: 'Valid temporary access token required.' };
        }
        const link = db
          .select()
          .from(temporaryAccessLinks)
          .where(eq(temporaryAccessLinks.tokenHash, sha256Hex(token)))
          .get();
        if (
          !link ||
          link.publicHostname !== hostname ||
          link.revokedAt ||
          new Date(link.expiresAt).getTime() <= Date.now() ||
          (link.maxUses !== null && link.usedCount >= link.maxUses)
        ) {
          return { allowed: false, status: 403, message: 'Temporary access link is invalid or expired.' };
        }
        db.update(temporaryAccessLinks)
          .set({ usedCount: link.usedCount + 1 })
          .where(eq(temporaryAccessLinks.id, link.id))
          .run();
      }
    }

    return { allowed: true };
  }

  async function handleWebhookRequest(
    slug: string,
    req: http.IncomingMessage,
    res: http.ServerResponse,
    parsedUrl: URL,
    clientIp: string,
  ): Promise<void> {
    const { db } = ensureDatabaseReady();
    const endpoint = db.select().from(webhookEndpoints).where(eq(webhookEndpoints.slug, slug)).get();
    if (!endpoint || !endpoint.enabled) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Webhook endpoint not found or disabled.' }));
      return;
    }
    if (endpoint.expiresAt && new Date(endpoint.expiresAt).getTime() <= Date.now()) {
      res.writeHead(410, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Webhook endpoint has expired.' }));
      return;
    }

    const chunks: Buffer[] = [];
    let totalBytes = 0;
    const maxWebhookBytes = 256 * 1024;
    for await (const chunk of req) {
      const buf = chunk as Buffer;
      totalBytes += buf.length;
      if (totalBytes <= maxWebhookBytes) chunks.push(buf);
    }
    const rawBody = Buffer.concat(chunks);
    const contentType = req.headers['content-type'] ?? null;

    let sigValid: boolean | null = null;
    if (endpoint.signatureProvider && endpoint.signatureProvider !== 'none' && endpoint.encryptedSigningSecret) {
      const secret = decryptSecret(endpoint.encryptedSigningSecret, {
        aad: `webhook_endpoints:${endpoint.id}`,
      });
      const sigHeader = req.headers[(endpoint.signatureHeader || 'x-webhook-signature').toLowerCase()];
      sigValid = verifyWebhookSignature(
        endpoint.signatureProvider,
        Array.isArray(sigHeader) ? sigHeader[0] : sigHeader,
        secret,
        rawBody,
      );
    }

    const sanitizedHeaders = redactHeaders(headersObjToSimple(req.headers));
    const sanitizedQuery = redactQueryParams(parsedUrl.searchParams);
    const sanitizedBodyObj = redactBodyByContentType(rawBody.toString('utf8'), contentType);

    // Optional forwarding to authorized local targets
    const rules = db
      .select()
      .from(webhookForwardingRules)
      .where(eq(webhookForwardingRules.endpointId, endpoint.id))
      .all()
      .filter((r) => r.enabled);

    let forwardedStatus: 'skipped' | 'success' | 'failed' = 'skipped';
    let forwardedResponseCode: number | null = null;
    let forwardedError: string | null = null;

    for (const rule of rules) {
      try {
        const target = new URL(rule.targetUrl);
        if (!isPrivateIp(target.hostname) && target.hostname !== 'localhost') {
          throw new Error('Webhook forwarding targets must be local/private development origins.');
        }
        const fwdHeaders: Record<string, string> = {
          'Content-Type': contentType || 'application/json',
        };
        if (rule.preserveHeaders) {
          for (const [k, v] of Object.entries(req.headers)) {
            if (['host', 'content-length', 'connection'].includes(k.toLowerCase())) continue;
            if (typeof v === 'string') fwdHeaders[k] = v;
          }
        }
        const fwdRes = await fetch(target.toString(), {
          method: req.method || 'POST',
          headers: fwdHeaders,
          body: rawBody,
          signal: AbortSignal.timeout(rule.timeoutMs),
        });
        forwardedResponseCode = fwdRes.status;
        if (fwdRes.ok) {
          forwardedStatus = 'success';
        } else {
          forwardedStatus = 'failed';
          forwardedError = `Target returned HTTP ${fwdRes.status}`;
          if (rule.failOnForwardError) {
            res.writeHead(502, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: false, error: forwardedError }));
            break;
          }
        }
      } catch (err) {
        forwardedStatus = 'failed';
        forwardedError = (err as Error).message;
        if (rule.failOnForwardError) {
          res.writeHead(502, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: forwardedError }));
          break;
        }
      }
    }

    db.insert(webhookEvents)
      .values({
        id: crypto.randomUUID(),
        endpointId: endpoint.id,
        method: req.method || 'POST',
        sanitizedHeaders: JSON.stringify(sanitizedHeaders),
        sanitizedQuery: JSON.stringify(sanitizedQuery),
        sanitizedBody: sanitizedBodyObj.body,
        contentType,
        sizeBytes: totalBytes,
        signatureValid: sigValid,
        forwardedStatus,
        forwardedResponseCode,
        forwardedError,
        sourceIp: clientIp,
      })
      .run();

    if (!res.headersSent) {
      if (endpoint.responseDelayMs > 0) {
        await new Promise((r) => setTimeout(r, Math.min(endpoint.responseDelayMs, 5000)));
      }
      const respHeaders = {
        'Content-Type': 'application/json',
        ...(JSON.parse(endpoint.responseHeadersJson || '{}') as Record<string, string>),
      };
      res.writeHead(endpoint.responseStatus || 200, respHeaders);
      res.end(endpoint.responseBody || '{"ok":true}');
    }
  }

  const server = http.createServer(async (req, res) => {
    totalRequests += 1;
    activeConnections += 1;
    const reqStartMs = performance.now();
    const receivedAt = new Date().toISOString();
    const requestId = crypto.randomUUID();
    const correlationId = (req.headers['x-correlation-id'] as string) || requestId;

    const cleanupConn = () => {
      activeConnections = Math.max(0, activeConnections - 1);
    };
    res.once('close', cleanupConn);

    const rawUrl = req.url || '/';
    const reqHostHeader = req.headers.host || 'localhost';
    const hostOnly = (reqHostHeader.split(':')[0] || 'localhost').toLowerCase();
    const parsedUrl = new URL(rawUrl, `http://${reqHostHeader}`);

    // Internal gateway health endpoint
    if (parsedUrl.pathname === '/__hqx_health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          status: 'ok',
          service: 'hostqubix-gateway',
          activeConnections,
          totalRequests,
          droppedLogs,
        }),
      );
      return;
    }

    // Internal webhook receiver endpoint
    if (parsedUrl.pathname.startsWith('/__hqx_webhook/')) {
      const slug = parsedUrl.pathname.slice('/__hqx_webhook/'.length).split('/')[0] || '';
      const clientIp = req.socket.remoteAddress || '127.0.0.1';
      await handleWebhookRequest(slug, req, res, parsedUrl, clientIp);
      return;
    }

    const routes = loadRoutesCached();
    const matched = matchRoute(routes, reqHostHeader, parsedUrl.pathname);

    if (!matched) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          error: 'NO_MATCHING_ROUTE',
          message: `No gateway route configured for host "${hostOnly}" and path "${parsedUrl.pathname}".`,
        }),
      );
      enqueueLog({
        id: crypto.randomUUID(),
        requestId,
        correlationId,
        route: null,
        method: req.method || 'GET',
        protocol: 'http',
        httpVersion: req.httpVersion,
        hostname: hostOnly,
        path: parsedUrl.pathname,
        sanitizedUrl: sanitizeUrl(parsedUrl.toString()),
        sanitizedQuery: parsedUrl.search ? JSON.stringify(redactQueryParams(parsedUrl.searchParams)) : null,
        sanitizedRequestHeaders: JSON.stringify(redactHeaders(headersObjToSimple(req.headers))),
        requestContentType: req.headers['content-type'] ?? null,
        requestSizeBytes: 0,
        reqBodyBuffer: null,
        reqBodyTruncated: false,
        responseStatus: 404,
        sanitizedResponseHeaders: null,
        responseContentType: 'application/json',
        responseSizeBytes: 0,
        respBodyBuffer: null,
        respBodyTruncated: false,
        clientIpMetadata: req.socket.remoteAddress ?? null,
        userAgent: req.headers['user-agent'] ?? null,
        sanitizedReferrer: req.headers.referer ? sanitizeUrl(req.headers.referer) : null,
        cloudflareRayId: (req.headers['cf-ray'] as string) ?? null,
        cloudflareCountry: (req.headers['cf-ipcountry'] as string) ?? null,
        originUrl: null,
        originStatus: null,
        timeToFirstByteMs: null,
        totalDurationMs: Number((performance.now() - reqStartMs).toFixed(2)),
        status: 'rejected',
        errorCode: 'NO_MATCHING_ROUTE',
        errorMessage: 'No gateway route matched host/path.',
        receivedAt,
        completedAt: new Date().toISOString(),
        captureReqBody: false,
        captureRespBody: false,
        maxReqBytes: 65536,
        maxRespBytes: 65536,
        extraFieldNames: [],
        retentionDays: 7,
      });
      return;
    }

    const clientIp = (req.socket.remoteAddress || '127.0.0.1').replace(/^::ffff:/, '');
    const protection = await checkEndpointProtection(matched.publicHostname, req, parsedUrl, clientIp);
    if (!protection.allowed) {
      res.writeHead(protection.status, {
        'Content-Type': 'application/json',
        ...(protection.headers ?? {}),
      });
      res.end(JSON.stringify({ error: protection.message }));
      return;
    }

    const policy = matched.trafficLoggingEnabled
      ? getEffectiveCapturePolicy(matched.capturePolicyId)
      : null;
    const extraHeaders = policy ? (JSON.parse(policy.sensitiveHeaderNamesJson || '[]') as string[]) : [];
    const extraFields = policy ? (JSON.parse(policy.sensitiveFieldNamesJson || '[]') as string[]) : [];
    const captureReq = shouldCaptureBody(policy, 'request', parsedUrl.pathname, req.method || 'GET');
    const maxReqBytes = policy?.maxRequestBodyBytes ?? 65536;
    const maxRespBytes = policy?.maxResponseBodyBytes ?? 65536;

    const reqBodyChunks: Buffer[] = [];
    let reqCapturedLen = 0;
    let reqTotalBytes = 0;
    let reqTruncated = false;

    const originUrlObj = new URL(rawUrl, matched.originUrl);
    const isHttpsOrigin = originUrlObj.protocol === 'https:';
    const transport = isHttpsOrigin ? https : http;

    const forwardHeaders: http.OutgoingHttpHeaders = stripHopByHop({ ...req.headers });
    if (matched.originHostHeader) {
      forwardHeaders.host = matched.originHostHeader;
    } else if (!matched.preserveHostHeader) {
      forwardHeaders.host = originUrlObj.host;
    }

    let ttfbMs: number | null = null;
    let logged = false;

    const proxyReq = transport.request(
      {
        protocol: originUrlObj.protocol,
        hostname: originUrlObj.hostname,
        port: originUrlObj.port || (isHttpsOrigin ? 443 : 80),
        path: `${originUrlObj.pathname}${originUrlObj.search}`,
        method: req.method,
        headers: forwardHeaders,
        timeout: matched.requestTimeoutMs,
        ...(isHttpsOrigin ? { rejectUnauthorized: matched.verifyOriginTls } : {}),
      },
      (proxyRes) => {
        ttfbMs = Number((performance.now() - reqStartMs).toFixed(2));
        const statusCode = proxyRes.statusCode ?? 502;
        const respHeaders = stripHopByHop({ ...proxyRes.headers });

        res.writeHead(statusCode, respHeaders);

        const captureResp = shouldCaptureBody(
          policy,
          'response',
          parsedUrl.pathname,
          req.method || 'GET',
          statusCode,
        );
        const respChunks: Buffer[] = [];
        let respCapturedLen = 0;
        let respTotalBytes = 0;
        let respTruncated = false;

        proxyRes.on('data', (chunk: Buffer) => {
          respTotalBytes += chunk.length;
          if (captureResp && respCapturedLen < maxRespBytes) {
            const remaining = maxRespBytes - respCapturedLen;
            respChunks.push(chunk.length > remaining ? chunk.subarray(0, remaining) : chunk);
            respCapturedLen += Math.min(chunk.length, remaining);
            if (chunk.length > remaining) respTruncated = true;
          } else if (captureResp) {
            respTruncated = true;
          }
          // Backpressure-aware streaming forwarding
          const ok = res.write(chunk);
          if (!ok) {
            proxyRes.pause();
            res.once('drain', () => proxyRes.resume());
          }
        });

        proxyRes.on('end', () => {
          res.end();
          if (logged || !policy || policy.mode === 'disabled') return;
          logged = true;
          const storedClientIp = policy.anonymizeClientIp ? anonymizeIp(clientIp) : clientIp;
          enqueueLog({
            id: crypto.randomUUID(),
            requestId,
            correlationId,
            route: matched,
            method: req.method || 'GET',
            protocol: 'http',
            httpVersion: req.httpVersion,
            hostname: hostOnly,
            path: parsedUrl.pathname,
            sanitizedUrl: sanitizeUrl(parsedUrl.toString(), { extraFieldNames: extraFields }),
            sanitizedQuery: parsedUrl.search
              ? JSON.stringify(redactQueryParams(parsedUrl.searchParams, { extraFieldNames: extraFields }))
              : null,
            sanitizedRequestHeaders: JSON.stringify(
              redactHeaders(headersObjToSimple(req.headers), { extraHeaderNames: extraHeaders }),
            ),
            requestContentType: req.headers['content-type'] ?? null,
            requestSizeBytes: reqTotalBytes,
            reqBodyBuffer: captureReq ? Buffer.concat(reqBodyChunks) : null,
            reqBodyTruncated: reqTruncated,
            responseStatus: statusCode,
            sanitizedResponseHeaders: JSON.stringify(
              redactHeaders(headersObjToSimple(proxyRes.headers), { extraHeaderNames: extraHeaders }),
            ),
            responseContentType: proxyRes.headers['content-type'] ?? null,
            responseSizeBytes: respTotalBytes,
            respBodyBuffer: captureResp ? Buffer.concat(respChunks) : null,
            respBodyTruncated: respTruncated,
            clientIpMetadata: storedClientIp,
            userAgent: req.headers['user-agent'] ?? null,
            sanitizedReferrer: req.headers.referer ? sanitizeUrl(req.headers.referer) : null,
            cloudflareRayId: (req.headers['cf-ray'] as string) ?? null,
            cloudflareCountry: (req.headers['cf-ipcountry'] as string) ?? null,
            originUrl: matched.originUrl,
            originStatus: statusCode,
            timeToFirstByteMs: ttfbMs,
            totalDurationMs: Number((performance.now() - reqStartMs).toFixed(2)),
            status: 'completed',
            errorCode: null,
            errorMessage: null,
            receivedAt,
            completedAt: new Date().toISOString(),
            captureReqBody: captureReq,
            captureRespBody: captureResp,
            maxReqBytes,
            maxRespBytes,
            extraFieldNames: extraFields,
            retentionDays: policy.retentionDays,
          });
        });

        proxyRes.on('error', (err) => {
          if (!res.headersSent) {
            res.writeHead(502, { 'Content-Type': 'application/json' });
          }
          res.end();
          if (!logged && policy) {
            logged = true;
            enqueueLog({
              id: crypto.randomUUID(),
              requestId,
              correlationId,
              route: matched,
              method: req.method || 'GET',
              protocol: 'http',
              httpVersion: req.httpVersion,
              hostname: hostOnly,
              path: parsedUrl.pathname,
              sanitizedUrl: sanitizeUrl(parsedUrl.toString()),
              sanitizedQuery: null,
              sanitizedRequestHeaders: JSON.stringify(redactHeaders(headersObjToSimple(req.headers))),
              requestContentType: req.headers['content-type'] ?? null,
              requestSizeBytes: reqTotalBytes,
              reqBodyBuffer: null,
              reqBodyTruncated: reqTruncated,
              responseStatus: statusCode,
              sanitizedResponseHeaders: null,
              responseContentType: null,
              responseSizeBytes: respTotalBytes,
              respBodyBuffer: null,
              respBodyTruncated: false,
              clientIpMetadata: clientIp,
              userAgent: req.headers['user-agent'] ?? null,
              sanitizedReferrer: null,
              cloudflareRayId: (req.headers['cf-ray'] as string) ?? null,
              cloudflareCountry: (req.headers['cf-ipcountry'] as string) ?? null,
              originUrl: matched.originUrl,
              originStatus: statusCode,
              timeToFirstByteMs: ttfbMs,
              totalDurationMs: Number((performance.now() - reqStartMs).toFixed(2)),
              status: 'failed',
              errorCode: 'ORIGIN_STREAM_ERROR',
              errorMessage: err.message,
              receivedAt,
              completedAt: new Date().toISOString(),
              captureReqBody: false,
              captureRespBody: false,
              maxReqBytes,
              maxRespBytes,
              extraFieldNames: extraFields,
              retentionDays: policy.retentionDays,
            });
          }
        });
      },
    );

    proxyReq.on('timeout', () => {
      proxyReq.destroy(new Error('Origin request timed out'));
    });

    proxyReq.on('error', (err) => {
      if (!res.headersSent) {
        const isTimeout = err.message.toLowerCase().includes('timed out');
        res.writeHead(isTimeout ? 504 : 502, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            error: isTimeout ? 'GATEWAY_TIMEOUT' : 'BAD_GATEWAY',
            message: err.message,
          }),
        );
      }
      if (!logged && policy && policy.mode !== 'disabled') {
        logged = true;
        enqueueLog({
          id: crypto.randomUUID(),
          requestId,
          correlationId,
          route: matched,
          method: req.method || 'GET',
          protocol: 'http',
          httpVersion: req.httpVersion,
          hostname: hostOnly,
          path: parsedUrl.pathname,
          sanitizedUrl: sanitizeUrl(parsedUrl.toString()),
          sanitizedQuery: null,
          sanitizedRequestHeaders: JSON.stringify(redactHeaders(headersObjToSimple(req.headers))),
          requestContentType: req.headers['content-type'] ?? null,
          requestSizeBytes: reqTotalBytes,
          reqBodyBuffer: captureReq ? Buffer.concat(reqBodyChunks) : null,
          reqBodyTruncated: reqTruncated,
          responseStatus: err.message.toLowerCase().includes('timed out') ? 504 : 502,
          sanitizedResponseHeaders: null,
          responseContentType: 'application/json',
          responseSizeBytes: 0,
          respBodyBuffer: null,
          respBodyTruncated: false,
          clientIpMetadata: clientIp,
          userAgent: req.headers['user-agent'] ?? null,
          sanitizedReferrer: null,
          cloudflareRayId: (req.headers['cf-ray'] as string) ?? null,
          cloudflareCountry: (req.headers['cf-ipcountry'] as string) ?? null,
          originUrl: matched.originUrl,
          originStatus: null,
          timeToFirstByteMs: null,
          totalDurationMs: Number((performance.now() - reqStartMs).toFixed(2)),
          status: err.message.toLowerCase().includes('timed out') ? 'timeout' : 'failed',
          errorCode: 'ORIGIN_UNREACHABLE',
          errorMessage: err.message,
          receivedAt,
          completedAt: new Date().toISOString(),
          captureReqBody: captureReq,
          captureRespBody: false,
          maxReqBytes,
          maxRespBytes,
          extraFieldNames: extraFields,
          retentionDays: policy.retentionDays,
        });
      }
    });

    // Streaming request body capture (capture limit never truncates forwarding)
    req.on('data', (chunk: Buffer) => {
      reqTotalBytes += chunk.length;
      if (captureReq && reqCapturedLen < maxReqBytes) {
        const remaining = maxReqBytes - reqCapturedLen;
        reqBodyChunks.push(chunk.length > remaining ? chunk.subarray(0, remaining) : chunk);
        reqCapturedLen += Math.min(chunk.length, remaining);
        if (chunk.length > remaining) reqTruncated = true;
      } else if (captureReq) {
        reqTruncated = true;
      }
      const ok = proxyReq.write(chunk);
      if (!ok) {
        req.pause();
        proxyReq.once('drain', () => req.resume());
      }
    });

    req.on('end', () => {
      proxyReq.end();
    });

    req.on('aborted', () => {
      proxyReq.destroy();
    });
  });

  // WebSocket upgrade tunneling
  server.on('upgrade', (req, socket, head) => {
    const reqHostHeader = req.headers.host || 'localhost';
    const parsedUrl = new URL(req.url || '/', `http://${reqHostHeader}`);
    const matched = matchRoute(loadRoutesCached(), reqHostHeader, parsedUrl.pathname);

    if (!matched || !matched.websocketEnabled) {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
      socket.destroy();
      return;
    }

    const origin = new URL(matched.originUrl);
    const targetPort = Number(origin.port) || (origin.protocol === 'https:' ? 443 : 80);
    const upstream = net.connect(targetPort, origin.hostname, () => {
      const headerLines = [`${req.method} ${parsedUrl.pathname}${parsedUrl.search} HTTP/${req.httpVersion}`];
      for (const [k, v] of Object.entries(req.headers)) {
        if (v === undefined) continue;
        if (Array.isArray(v)) {
          for (const item of v) headerLines.push(`${k}: ${item}`);
        } else {
          headerLines.push(`${k}: ${v}`);
        }
      }
      headerLines.push('', '');
      upstream.write(headerLines.join('\r\n'));
      if (head.length > 0) upstream.write(head);
      socket.pipe(upstream);
      upstream.pipe(socket);
    });

    upstream.on('error', () => {
      socket.destroy();
    });
    socket.on('error', () => {
      upstream.destroy();
    });
  });

  let heartbeatTimer: NodeJS.Timeout | undefined;
  if (options.enableDbHeartbeat !== false) {
    heartbeatTimer = setInterval(() => {
      try {
        const { db } = ensureDatabaseReady();
        db.update(gatewayInstances)
          .set({
            status: 'running',
            pid: process.pid,
            activeConnections,
            droppedLogCount: droppedLogs,
            lastHeartbeatAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          })
          .where(eq(gatewayInstances.id, instanceId))
          .run();
      } catch {
        // ignore transient DB lock
      }
    }, 5000);
    heartbeatTimer.unref();
  }

  return {
    server,
    host,
    port,
    getStats: () => ({ activeConnections, totalRequests, droppedLogs }),
    close: async () => {
      if (heartbeatTimer) clearInterval(heartbeatTimer);
      flushLogs();
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
    },
  };
}
