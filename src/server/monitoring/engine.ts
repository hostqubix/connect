import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import tls from 'node:tls';
import { and, desc, eq, gte, lte } from 'drizzle-orm';
import { ensureDatabaseReady } from '@/server/database/migrate';
import {
  healthCheckAttempts,
  healthCheckResults,
  healthIncidents,
  healthMonitors,
  healthStatusEvents,
  projectProcesses,
  tunnelHostnames,
} from '@/server/database/schema';
import { decryptSecret } from '@/server/encryption/service';
import { createNotification } from '@/server/notifications/service';
import { isPidAlive } from '@/server/platforms';
import { redactBodyByContentType, redactHeaders } from '@/server/security/redaction';
import { validateOutboundUrl } from '@/server/security/validation';

interface AssertionRule {
  type: 'status' | 'header_contains' | 'body_contains' | 'json_equals';
  key?: string;
  value: string;
}

interface CheckOutcome {
  status: 'up' | 'degraded' | 'down' | 'timeout' | 'error';
  responseStatusCode: number | null;
  sanitizedRequestHeaders: Record<string, string | string[]> | null;
  sanitizedResponseHeaders: Record<string, string | string[]> | null;
  sanitizedResponseBody: string | null;
  responseContentType: string | null;
  responseSizeBytes: number | null;
  responseBodyTruncated: boolean;
  resolvedIpAddress: string | null;
  dnsDurationMs: number | null;
  connectionDurationMs: number | null;
  tlsDurationMs: number | null;
  timeToFirstByteMs: number | null;
  downloadDurationMs: number | null;
  totalDurationMs: number;
  tlsCertificateMetadata: Record<string, unknown> | null;
  assertionResults: Array<{ rule: AssertionRule; passed: boolean; detail: string }> | null;
  errorCode: string | null;
  errorMessage: string | null;
}

function percentile(sorted: number[], p: number): number | null {
  if (sorted.length === 0) return null;
  const idx = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.max(0, Math.min(sorted.length - 1, idx))] ?? null;
}

function evaluateJsonPath(obj: unknown, pathExpr: string): unknown {
  const parts = pathExpr.replace(/^\$\.?/, '').split('.').filter(Boolean);
  let curr: unknown = obj;
  for (const part of parts) {
    if (curr === null || typeof curr !== 'object') return undefined;
    curr = (curr as Record<string, unknown>)[part];
  }
  return curr;
}

async function runHttpCheck(
  monitor: typeof healthMonitors.$inferSelect,
): Promise<CheckOutcome> {
  const targetUrl = monitor.targetUrl;
  if (!targetUrl) {
    return {
      status: 'error',
      responseStatusCode: null,
      sanitizedRequestHeaders: null,
      sanitizedResponseHeaders: null,
      sanitizedResponseBody: null,
      responseContentType: null,
      responseSizeBytes: null,
      responseBodyTruncated: false,
      resolvedIpAddress: null,
      dnsDurationMs: null,
      connectionDurationMs: null,
      tlsDurationMs: null,
      timeToFirstByteMs: null,
      downloadDurationMs: null,
      totalDurationMs: 0,
      tlsCertificateMetadata: null,
      assertionResults: null,
      errorCode: 'MISSING_TARGET_URL',
      errorMessage: 'Monitor has no target URL configured.',
    };
  }

  const t0 = performance.now();
  let resolvedIp: string | null = null;
  let dnsMs: number | null = null;

  try {
    const dnsStart = performance.now();
    const { url, resolvedIps } = await validateOutboundUrl(targetUrl, {
      allowLoopback: true,
      allowPrivate: true,
      allowExternal: true, // health monitors are explicitly configured by authenticated admin
      resolveDns: true,
    });
    dnsMs = Number((performance.now() - dnsStart).toFixed(2));
    resolvedIp = resolvedIps[0] ?? null;

    const method = (monitor.requestMethod || 'GET').toUpperCase();
    const isStateChanging = !['GET', 'HEAD', 'OPTIONS'].includes(method);
    if (isStateChanging && !monitor.stateChangingApproved) {
      return {
        status: 'error',
        responseStatusCode: null,
        sanitizedRequestHeaders: null,
        sanitizedResponseHeaders: null,
        sanitizedResponseBody: null,
        responseContentType: null,
        responseSizeBytes: null,
        responseBodyTruncated: false,
        resolvedIpAddress: resolvedIp,
        dnsDurationMs: dnsMs,
        connectionDurationMs: null,
        tlsDurationMs: null,
        timeToFirstByteMs: null,
        downloadDurationMs: null,
        totalDurationMs: Number((performance.now() - t0).toFixed(2)),
        tlsCertificateMetadata: null,
        assertionResults: null,
        errorCode: 'STATE_CHANGING_UNAPPROVED',
        errorMessage: `HTTP method ${method} requires explicit approval before running as a health check.`,
      };
    }

    const reqHeaders: Record<string, string> = {
      'User-Agent': 'Connect-Monitor/1.2',
    };
    if (monitor.encryptedRequestHeaders) {
      try {
        const decrypted = decryptSecret(monitor.encryptedRequestHeaders, {
          aad: `health_monitors:${monitor.id}:headers`,
        });
        const parsed = JSON.parse(decrypted) as Record<string, string>;
        Object.assign(reqHeaders, parsed);
      } catch {
        // leave default headers
      }
    }

    let reqBody: string | undefined;
    if (isStateChanging && monitor.encryptedRequestBody) {
      try {
        reqBody = decryptSecret(monitor.encryptedRequestBody, {
          aad: `health_monitors:${monitor.id}:body`,
        });
      } catch {
        reqBody = undefined;
      }
    }

    const reqStart = performance.now();
    const response = await fetch(url.toString(), {
      method,
      headers: reqHeaders,
      body: reqBody,
      redirect: monitor.followRedirects ? 'follow' : 'manual',
      signal: AbortSignal.timeout(monitor.timeoutMs),
    });
    const ttfbMs = Number((performance.now() - reqStart).toFixed(2));

    const respHeaders: Record<string, string> = {};
    response.headers.forEach((v, k) => {
      respHeaders[k] = v;
    });
    const contentType = response.headers.get('content-type');

    const dlStart = performance.now();
    let rawBody = '';
    let sizeBytes = 0;
    let truncated = false;
    let sanitizedBody: string | null = null;

    if (method !== 'HEAD' && monitor.captureResponse) {
      const limit = Math.min(Math.max(monitor.captureLimitBytes || 32768, 1024), 262144);
      const buf = Buffer.from(await response.arrayBuffer());
      sizeBytes = buf.length;
      if (buf.length > limit) {
        truncated = true;
        rawBody = buf.subarray(0, limit).toString('utf8');
      } else {
        rawBody = buf.toString('utf8');
      }
      const redacted = redactBodyByContentType(rawBody, contentType);
      sanitizedBody = redacted.body;
    } else {
      const cl = response.headers.get('content-length');
      sizeBytes = cl ? Number(cl) || 0 : 0;
    }
    const dlMs = Number((performance.now() - dlStart).toFixed(2));
    const totalMs = Number((performance.now() - t0).toFixed(2));

    const expectedStatuses = JSON.parse(monitor.expectedStatusCodes || '[200]') as number[];
    const statusOk = expectedStatuses.includes(response.status);

    const assertions: AssertionRule[] = monitor.responseAssertions
      ? (JSON.parse(monitor.responseAssertions) as AssertionRule[])
      : [];
    const assertionResults: Array<{ rule: AssertionRule; passed: boolean; detail: string }> = [];
    let allAssertionsPassed = statusOk;

    for (const rule of assertions) {
      if (rule.type === 'status') {
        const passed = String(response.status) === rule.value;
        assertionResults.push({ rule, passed, detail: `Actual status: ${response.status}` });
        if (!passed) allAssertionsPassed = false;
      } else if (rule.type === 'header_contains' && rule.key) {
        const actual = respHeaders[rule.key.toLowerCase()] || '';
        const passed = actual.toLowerCase().includes(rule.value.toLowerCase());
        assertionResults.push({ rule, passed, detail: passed ? 'Header matched' : `Header "${rule.key}" mismatch` });
        if (!passed) allAssertionsPassed = false;
      } else if (rule.type === 'body_contains') {
        const passed = rawBody.includes(rule.value);
        assertionResults.push({ rule, passed, detail: passed ? 'Substring found' : 'Substring not found' });
        if (!passed) allAssertionsPassed = false;
      } else if (rule.type === 'json_equals' && rule.key) {
        let passed = false;
        let detail = 'Invalid JSON response';
        try {
          const parsed = JSON.parse(rawBody) as unknown;
          const val = evaluateJsonPath(parsed, rule.key);
          passed = String(val) === rule.value;
          detail = `Actual: ${String(val)}`;
        } catch {
          passed = false;
        }
        assertionResults.push({ rule, passed, detail });
        if (!passed) allAssertionsPassed = false;
      }
    }

    let finalStatus: CheckOutcome['status'] = allAssertionsPassed ? 'up' : 'down';
    if (finalStatus === 'up' && totalMs > monitor.responseTimeThresholdMs) {
      finalStatus = 'degraded';
    }

    return {
      status: finalStatus,
      responseStatusCode: response.status,
      sanitizedRequestHeaders: redactHeaders(reqHeaders),
      sanitizedResponseHeaders: redactHeaders(respHeaders),
      sanitizedResponseBody: sanitizedBody,
      responseContentType: contentType,
      responseSizeBytes: sizeBytes,
      responseBodyTruncated: truncated,
      resolvedIpAddress: resolvedIp,
      dnsDurationMs: dnsMs,
      connectionDurationMs: null,
      tlsDurationMs: null,
      timeToFirstByteMs: ttfbMs,
      downloadDurationMs: dlMs,
      totalDurationMs: totalMs,
      tlsCertificateMetadata: null,
      assertionResults: assertionResults.length > 0 ? assertionResults : null,
      errorCode: allAssertionsPassed ? null : statusOk ? 'ASSERTION_FAILED' : `HTTP_${response.status}`,
      errorMessage: allAssertionsPassed
        ? null
        : statusOk
          ? 'One or more response assertions failed.'
          : `Unexpected HTTP status ${response.status}`,
    };
  } catch (err) {
    const isTimeout = err instanceof DOMException && err.name === 'AbortError';
    return {
      status: isTimeout ? 'timeout' : 'down',
      responseStatusCode: null,
      sanitizedRequestHeaders: null,
      sanitizedResponseHeaders: null,
      sanitizedResponseBody: null,
      responseContentType: null,
      responseSizeBytes: null,
      responseBodyTruncated: false,
      resolvedIpAddress: resolvedIp,
      dnsDurationMs: dnsMs,
      connectionDurationMs: null,
      tlsDurationMs: null,
      timeToFirstByteMs: null,
      downloadDurationMs: null,
      totalDurationMs: Number((performance.now() - t0).toFixed(2)),
      tlsCertificateMetadata: null,
      assertionResults: null,
      errorCode: isTimeout ? 'TIMEOUT' : 'CONNECTION_ERROR',
      errorMessage: (err as Error).message,
    };
  }
}

async function runTcpCheck(monitor: typeof healthMonitors.$inferSelect): Promise<CheckOutcome> {
  const host = monitor.targetHost || '127.0.0.1';
  const port = monitor.targetPort || 80;
  const t0 = performance.now();

  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    let finished = false;
    const finish = (outcome: CheckOutcome) => {
      if (finished) return;
      finished = true;
      socket.destroy();
      resolve(outcome);
    };

    socket.setTimeout(monitor.timeoutMs);
    socket.on('connect', () => {
      const ms = Number((performance.now() - t0).toFixed(2));
      finish({
        status: ms > monitor.responseTimeThresholdMs ? 'degraded' : 'up',
        responseStatusCode: null,
        sanitizedRequestHeaders: null,
        sanitizedResponseHeaders: null,
        sanitizedResponseBody: null,
        responseContentType: null,
        responseSizeBytes: null,
        responseBodyTruncated: false,
        resolvedIpAddress: socket.remoteAddress ?? null,
        dnsDurationMs: null,
        connectionDurationMs: ms,
        tlsDurationMs: null,
        timeToFirstByteMs: null,
        downloadDurationMs: null,
        totalDurationMs: ms,
        tlsCertificateMetadata: null,
        assertionResults: null,
        errorCode: null,
        errorMessage: null,
      });
    });

    socket.on('timeout', () => {
      finish({
        status: 'timeout',
        responseStatusCode: null,
        sanitizedRequestHeaders: null,
        sanitizedResponseHeaders: null,
        sanitizedResponseBody: null,
        responseContentType: null,
        responseSizeBytes: null,
        responseBodyTruncated: false,
        resolvedIpAddress: null,
        dnsDurationMs: null,
        connectionDurationMs: null,
        tlsDurationMs: null,
        timeToFirstByteMs: null,
        downloadDurationMs: null,
        totalDurationMs: Number((performance.now() - t0).toFixed(2)),
        tlsCertificateMetadata: null,
        assertionResults: null,
        errorCode: 'TCP_TIMEOUT',
        errorMessage: `TCP connection to ${host}:${port} timed out`,
      });
    });

    socket.on('error', (err) => {
      finish({
        status: 'down',
        responseStatusCode: null,
        sanitizedRequestHeaders: null,
        sanitizedResponseHeaders: null,
        sanitizedResponseBody: null,
        responseContentType: null,
        responseSizeBytes: null,
        responseBodyTruncated: false,
        resolvedIpAddress: null,
        dnsDurationMs: null,
        connectionDurationMs: null,
        tlsDurationMs: null,
        timeToFirstByteMs: null,
        downloadDurationMs: null,
        totalDurationMs: Number((performance.now() - t0).toFixed(2)),
        tlsCertificateMetadata: null,
        assertionResults: null,
        errorCode: 'TCP_ERROR',
        errorMessage: err.message,
      });
    });
  });
}

async function runDnsCheck(monitor: typeof healthMonitors.$inferSelect): Promise<CheckOutcome> {
  const host = monitor.targetHost || (monitor.targetUrl ? new URL(monitor.targetUrl).hostname : '');
  const t0 = performance.now();
  try {
    const records = await dns.lookup(host, { all: true });
    const ms = Number((performance.now() - t0).toFixed(2));
    return {
      status: records.length > 0 ? 'up' : 'down',
      responseStatusCode: null,
      sanitizedRequestHeaders: null,
      sanitizedResponseHeaders: null,
      sanitizedResponseBody: JSON.stringify(records),
      responseContentType: 'application/json',
      responseSizeBytes: null,
      responseBodyTruncated: false,
      resolvedIpAddress: records[0]?.address ?? null,
      dnsDurationMs: ms,
      connectionDurationMs: null,
      tlsDurationMs: null,
      timeToFirstByteMs: null,
      downloadDurationMs: null,
      totalDurationMs: ms,
      tlsCertificateMetadata: null,
      assertionResults: null,
      errorCode: records.length > 0 ? null : 'DNS_EMPTY',
      errorMessage: records.length > 0 ? null : `No DNS records found for ${host}`,
    };
  } catch (err) {
    return {
      status: 'down',
      responseStatusCode: null,
      sanitizedRequestHeaders: null,
      sanitizedResponseHeaders: null,
      sanitizedResponseBody: null,
      responseContentType: null,
      responseSizeBytes: null,
      responseBodyTruncated: false,
      resolvedIpAddress: null,
      dnsDurationMs: Number((performance.now() - t0).toFixed(2)),
      connectionDurationMs: null,
      tlsDurationMs: null,
      timeToFirstByteMs: null,
      downloadDurationMs: null,
      totalDurationMs: Number((performance.now() - t0).toFixed(2)),
      tlsCertificateMetadata: null,
      assertionResults: null,
      errorCode: 'DNS_ERROR',
      errorMessage: (err as Error).message,
    };
  }
}

async function runTlsCheck(monitor: typeof healthMonitors.$inferSelect): Promise<CheckOutcome> {
  const host = monitor.targetHost || (monitor.targetUrl ? new URL(monitor.targetUrl).hostname : '');
  const port = monitor.targetPort || 443;
  const t0 = performance.now();

  return new Promise((resolve) => {
    const socket = tls.connect({
      host,
      port,
      servername: host,
      rejectUnauthorized: monitor.verifyTls,
      timeout: monitor.timeoutMs,
    });
    let done = false;
    const finish = (outcome: CheckOutcome) => {
      if (done) return;
      done = true;
      socket.destroy();
      resolve(outcome);
    };

    socket.on('secureConnect', () => {
      const cert = socket.getPeerCertificate();
      const ms = Number((performance.now() - t0).toFixed(2));
      const validTo = cert.valid_to ? new Date(cert.valid_to) : null;
      const daysRemaining = validTo
        ? Math.floor((validTo.getTime() - Date.now()) / 86_400_000)
        : null;
      const certMeta = {
        subject: cert.subject?.CN ?? null,
        issuer: cert.issuer?.CN ?? cert.issuer?.O ?? null,
        validFrom: cert.valid_from ?? null,
        validTo: cert.valid_to ?? null,
        daysRemaining,
        fingerprint256: cert.fingerprint256 ?? null,
        authorized: socket.authorized,
        protocol: socket.getProtocol(),
      };
      const status: CheckOutcome['status'] =
        daysRemaining !== null && daysRemaining <= 0
          ? 'down'
          : daysRemaining !== null && daysRemaining <= 14
            ? 'degraded'
            : 'up';

      finish({
        status,
        responseStatusCode: null,
        sanitizedRequestHeaders: null,
        sanitizedResponseHeaders: null,
        sanitizedResponseBody: JSON.stringify(certMeta),
        responseContentType: 'application/json',
        responseSizeBytes: null,
        responseBodyTruncated: false,
        resolvedIpAddress: socket.remoteAddress ?? null,
        dnsDurationMs: null,
        connectionDurationMs: null,
        tlsDurationMs: ms,
        timeToFirstByteMs: null,
        downloadDurationMs: null,
        totalDurationMs: ms,
        tlsCertificateMetadata: certMeta,
        assertionResults: null,
        errorCode: status === 'down' ? 'CERT_EXPIRED' : null,
        errorMessage:
          status === 'down'
            ? 'TLS certificate has expired.'
            : status === 'degraded'
              ? `TLS certificate expires in ${daysRemaining} days.`
              : null,
      });
    });

    socket.on('timeout', () => {
      finish({
        status: 'timeout',
        responseStatusCode: null,
        sanitizedRequestHeaders: null,
        sanitizedResponseHeaders: null,
        sanitizedResponseBody: null,
        responseContentType: null,
        responseSizeBytes: null,
        responseBodyTruncated: false,
        resolvedIpAddress: null,
        dnsDurationMs: null,
        connectionDurationMs: null,
        tlsDurationMs: null,
        timeToFirstByteMs: null,
        downloadDurationMs: null,
        totalDurationMs: Number((performance.now() - t0).toFixed(2)),
        tlsCertificateMetadata: null,
        assertionResults: null,
        errorCode: 'TLS_TIMEOUT',
        errorMessage: `TLS handshake with ${host}:${port} timed out`,
      });
    });

    socket.on('error', (err) => {
      finish({
        status: 'down',
        responseStatusCode: null,
        sanitizedRequestHeaders: null,
        sanitizedResponseHeaders: null,
        sanitizedResponseBody: null,
        responseContentType: null,
        responseSizeBytes: null,
        responseBodyTruncated: false,
        resolvedIpAddress: null,
        dnsDurationMs: null,
        connectionDurationMs: null,
        tlsDurationMs: null,
        timeToFirstByteMs: null,
        downloadDurationMs: null,
        totalDurationMs: Number((performance.now() - t0).toFixed(2)),
        tlsCertificateMetadata: null,
        assertionResults: null,
        errorCode: 'TLS_ERROR',
        errorMessage: err.message,
      });
    });
  });
}

function runProcessCheck(monitor: typeof healthMonitors.$inferSelect): CheckOutcome {
  const { db } = ensureDatabaseReady();
  const proc = monitor.projectServiceId
    ? db
        .select()
        .from(projectProcesses)
        .where(eq(projectProcesses.serviceId, monitor.projectServiceId))
        .get()
    : null;

  const alive = Boolean(proc?.pid && isPidAlive(proc.pid));
  return {
    status: alive ? 'up' : 'down',
    responseStatusCode: null,
    sanitizedRequestHeaders: null,
    sanitizedResponseHeaders: null,
    sanitizedResponseBody: JSON.stringify({ pid: proc?.pid ?? null, status: proc?.status ?? 'missing' }),
    responseContentType: 'application/json',
    responseSizeBytes: null,
    responseBodyTruncated: false,
    resolvedIpAddress: null,
    dnsDurationMs: null,
    connectionDurationMs: null,
    tlsDurationMs: null,
    timeToFirstByteMs: null,
    downloadDurationMs: null,
    totalDurationMs: 0,
    tlsCertificateMetadata: null,
    assertionResults: null,
    errorCode: alive ? null : 'PROCESS_DOWN',
    errorMessage: alive ? null : 'Monitored local process is not running.',
  };
}

export async function executeHealthMonitor(monitorId: string, correlationId?: string) {
  const { db } = ensureDatabaseReady();
  const monitor = db.select().from(healthMonitors).where(eq(healthMonitors.id, monitorId)).get();
  if (!monitor) throw new Error('Health monitor not found.');

  const executionId = crypto.randomUUID();
  const startedAtIso = new Date().toISOString();
  const maxAttempts = Math.max(1, (monitor.retryCount ?? 0) + 1);

  let outcome: CheckOutcome | null = null;
  let attemptsExecuted = 0;
  const attemptRecords: Array<{
    attemptNumber: number;
    status: string;
    durationMs: number;
    errorCode: string | null;
    errorMessage: string | null;
    startedAt: string;
    completedAt: string;
  }> = [];

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    attemptsExecuted = attempt;
    const aStart = new Date().toISOString();
    switch (monitor.monitorType) {
      case 'tcp':
        outcome = await runTcpCheck(monitor);
        break;
      case 'dns':
        outcome = await runDnsCheck(monitor);
        break;
      case 'tls':
        outcome = await runTlsCheck(monitor);
        break;
      case 'process':
        outcome = runProcessCheck(monitor);
        break;
      default:
        outcome = await runHttpCheck(monitor);
        break;
    }
    const aEnd = new Date().toISOString();
    attemptRecords.push({
      attemptNumber: attempt,
      status: outcome.status,
      durationMs: outcome.totalDurationMs,
      errorCode: outcome.errorCode,
      errorMessage: outcome.errorMessage,
      startedAt: aStart,
      completedAt: aEnd,
    });

    if (outcome.status === 'up' || outcome.status === 'degraded') break;
    if (attempt < maxAttempts && monitor.retryDelayMs > 0) {
      await new Promise((r) => setTimeout(r, Math.min(monitor.retryDelayMs, 5000)));
    }
  }

  const finalOutcome = outcome!;
  const completedAtIso = new Date().toISOString();
  const resultId = crypto.randomUUID();

  db.insert(healthCheckResults)
    .values({
      id: resultId,
      monitorId: monitor.id,
      executionId,
      correlationId: correlationId ?? executionId,
      checkType: monitor.monitorType,
      targetUrl: monitor.targetUrl,
      requestMethod: monitor.requestMethod,
      sanitizedRequestHeaders: finalOutcome.sanitizedRequestHeaders
        ? JSON.stringify(finalOutcome.sanitizedRequestHeaders)
        : null,
      responseStatusCode: finalOutcome.responseStatusCode,
      sanitizedResponseHeaders: finalOutcome.sanitizedResponseHeaders
        ? JSON.stringify(finalOutcome.sanitizedResponseHeaders)
        : null,
      sanitizedResponseBody: finalOutcome.sanitizedResponseBody,
      responseContentType: finalOutcome.responseContentType,
      responseSizeBytes: finalOutcome.responseSizeBytes,
      responseBodyTruncated: finalOutcome.responseBodyTruncated,
      resolvedIpAddress: finalOutcome.resolvedIpAddress,
      dnsDurationMs: finalOutcome.dnsDurationMs,
      connectionDurationMs: finalOutcome.connectionDurationMs,
      tlsDurationMs: finalOutcome.tlsDurationMs,
      timeToFirstByteMs: finalOutcome.timeToFirstByteMs,
      downloadDurationMs: finalOutcome.downloadDurationMs,
      totalDurationMs: finalOutcome.totalDurationMs,
      tlsCertificateMetadata: finalOutcome.tlsCertificateMetadata
        ? JSON.stringify(finalOutcome.tlsCertificateMetadata)
        : null,
      assertionResults: finalOutcome.assertionResults
        ? JSON.stringify(finalOutcome.assertionResults)
        : null,
      status: finalOutcome.status,
      attemptNumber: attemptsExecuted,
      errorCode: finalOutcome.errorCode,
      errorMessage: finalOutcome.errorMessage,
      startedAt: startedAtIso,
      completedAt: completedAtIso,
    })
    .run();

  for (const ar of attemptRecords) {
    db.insert(healthCheckAttempts)
      .values({ id: crypto.randomUUID(), resultId, ...ar })
      .run();
  }

  // Evaluate state transitions & incident lifecycle
  const isSuccess = finalOutcome.status === 'up' || finalOutcome.status === 'degraded';
  const prevStatus = monitor.currentStatus;
  const nextFailures = isSuccess ? 0 : monitor.consecutiveFailures + 1;
  const nextSuccesses = isSuccess ? monitor.consecutiveSuccesses + 1 : 0;
  let nextStatus = prevStatus;

  if (isSuccess) {
    if (prevStatus === 'down') {
      if (nextSuccesses >= monitor.recoveryThreshold) {
        nextStatus = finalOutcome.status;
      }
    } else {
      nextStatus = finalOutcome.status;
    }
  } else {
    if (nextFailures >= monitor.failureThreshold) {
      nextStatus = 'down';
    }
  }

  const nextCheckAt = new Date(Date.now() + Math.max(10, monitor.intervalSeconds) * 1000).toISOString();
  db.update(healthMonitors)
    .set({
      currentStatus: nextStatus,
      consecutiveFailures: nextFailures,
      consecutiveSuccesses: nextSuccesses,
      lastCheckedAt: completedAtIso,
      ...(isSuccess ? { lastSuccessAt: completedAtIso } : { lastFailureAt: completedAtIso }),
      nextCheckAt,
      updatedAt: completedAtIso,
    })
    .where(eq(healthMonitors.id, monitor.id))
    .run();

  if (nextStatus !== prevStatus) {
    db.insert(healthStatusEvents)
      .values({
        id: crypto.randomUUID(),
        monitorId: monitor.id,
        previousStatus: prevStatus,
        newStatus: nextStatus,
        triggerResultId: resultId,
        reason: finalOutcome.errorMessage || `Status transitioned to ${nextStatus}`,
      })
      .run();
  }

  // Prevent duplicate active incidents
  const openIncident = db
    .select()
    .from(healthIncidents)
    .where(
      and(
        eq(healthIncidents.monitorId, monitor.id),
        eq(healthIncidents.status, 'open'),
      ),
    )
    .get();

  if (nextStatus === 'down' && !openIncident) {
    db.insert(healthIncidents)
      .values({
        id: crypto.randomUUID(),
        monitorId: monitor.id,
        status: 'open',
        severity: 'critical',
        failureReason: finalOutcome.errorMessage || `Check failed (${finalOutcome.errorCode})`,
        failureCount: nextFailures,
        triggerResultId: resultId,
        startedAt: completedAtIso,
      })
      .run();
    createNotification({
      title: `Monitor Down: ${monitor.name}`,
      message: finalOutcome.errorMessage || `Health check failed after ${nextFailures} attempts.`,
      severity: 'error',
      category: 'monitoring',
      resourceType: 'health_monitor',
      resourceId: monitor.id,
      dedupKey: `monitor_down:${monitor.id}`,
    });
  } else if (nextStatus === 'down' && openIncident) {
    db.update(healthIncidents)
      .set({
        failureCount: openIncident.failureCount + 1,
        failureReason: finalOutcome.errorMessage || openIncident.failureReason,
        updatedAt: completedAtIso,
      })
      .where(eq(healthIncidents.id, openIncident.id))
      .run();
  } else if (isSuccess && nextStatus !== 'down' && openIncident) {
    const downtimeMs = Math.max(
      0,
      new Date(completedAtIso).getTime() - new Date(openIncident.startedAt).getTime(),
    );
    db.update(healthIncidents)
      .set({
        status: 'resolved',
        recoveryCount: nextSuccesses,
        resolvedAt: completedAtIso,
        downtimeDurationMs: downtimeMs,
        updatedAt: completedAtIso,
      })
      .where(eq(healthIncidents.id, openIncident.id))
      .run();
    createNotification({
      title: `Monitor Recovered: ${monitor.name}`,
      message: `Service recovered after ${Math.round(downtimeMs / 1000)}s of observed downtime.`,
      severity: 'success',
      category: 'monitoring',
      resourceType: 'health_monitor',
      resourceId: monitor.id,
      dedupKey: `monitor_recovered:${monitor.id}`,
    });
  }

  return { resultId, status: nextStatus, checkResult: finalOutcome };
}

const activeMonitorChecks = new Set<string>();

export async function runDueHealthChecks(limit = 10): Promise<number> {
  const { db } = ensureDatabaseReady();
  const nowIso = new Date().toISOString();
  const due = db
    .select()
    .from(healthMonitors)
    .where(and(eq(healthMonitors.enabled, true), lte(healthMonitors.nextCheckAt, nowIso)))
    .limit(limit)
    .all();

  const unsetNext = db
    .select()
    .from(healthMonitors)
    .where(eq(healthMonitors.enabled, true))
    .all()
    .filter((m) => !m.nextCheckAt)
    .slice(0, Math.max(0, limit - due.length));

  const targets = [...due, ...unsetNext].filter((m) => !activeMonitorChecks.has(m.id));
  await Promise.all(
    targets.map(async (m) => {
      activeMonitorChecks.add(m.id);
      try {
        await executeHealthMonitor(m.id);
      } catch {
        // recorded in monitor result
      } finally {
        activeMonitorChecks.delete(m.id);
      }
    }),
  );
  return targets.length;
}

export function computeMonitorStatistics(monitorId: string, periodHours = 24) {
  const { db } = ensureDatabaseReady();
  const sinceIso = new Date(Date.now() - periodHours * 3_600_000).toISOString();
  const results = db
    .select()
    .from(healthCheckResults)
    .where(
      and(
        eq(healthCheckResults.monitorId, monitorId),
        gte(healthCheckResults.createdAt, sinceIso),
      ),
    )
    .orderBy(desc(healthCheckResults.createdAt))
    .all();

  const totalChecks = results.length;
  const successfulChecks = results.filter(
    (r) => r.status === 'up' || r.status === 'degraded',
  ).length;
  const failedChecks = totalChecks - successfulChecks;
  const durations = results
    .map((r) => r.totalDurationMs)
    .filter((d): d is number => typeof d === 'number' && !Number.isNaN(d))
    .sort((a, b) => a - b);

  const avg =
    durations.length > 0
      ? Number((durations.reduce((sum, v) => sum + v, 0) / durations.length).toFixed(2))
      : null;

  const incidents = db
    .select()
    .from(healthIncidents)
    .where(
      and(
        eq(healthIncidents.monitorId, monitorId),
        gte(healthIncidents.startedAt, sinceIso),
      ),
    )
    .all();

  const totalDowntimeMs = incidents.reduce((sum, i) => sum + (i.downtimeDurationMs ?? 0), 0);

  return {
    totalChecks,
    successfulChecks,
    failedChecks,
    observedUptimePercent:
      totalChecks > 0 ? Number(((successfulChecks / totalChecks) * 100).toFixed(2)) : null,
    avgDurationMs: avg,
    minDurationMs: durations[0] ?? null,
    maxDurationMs: durations[durations.length - 1] ?? null,
    medianDurationMs: percentile(durations, 50),
    p95DurationMs: percentile(durations, 95),
    p99DurationMs: percentile(durations, 99),
    incidentCount: incidents.length,
    totalDowntimeMs,
  };
}

export function discoverSuggestedMonitors(): Array<{
  name: string;
  monitorType: string;
  targetUrl: string;
  hostnameId: string | null;
  tunnelId: string | null;
}> {
  const { db } = ensureDatabaseReady();
  const hosts = db.select().from(tunnelHostnames).all();
  const existing = db.select().from(healthMonitors).all();
  const existingUrls = new Set(existing.map((m) => m.targetUrl));

  const suggestions: Array<{
    name: string;
    monitorType: string;
    targetUrl: string;
    hostnameId: string | null;
    tunnelId: string | null;
  }> = [];

  for (const h of hosts) {
    if (h.hostname.startsWith('*.')) continue;
    const publicUrl = `https://${h.hostname}${h.pathPattern || '/'}`;
    if (!existingUrls.has(publicUrl)) {
      suggestions.push({
        name: `Public: ${h.hostname}`,
        monitorType: 'https',
        targetUrl: publicUrl,
        hostnameId: h.id,
        tunnelId: h.tunnelId,
      });
    }
    if (h.serviceUrl.startsWith('http://') || h.serviceUrl.startsWith('https://')) {
      if (!existingUrls.has(h.serviceUrl)) {
        suggestions.push({
          name: `Origin: ${h.hostname}`,
          monitorType: h.serviceUrl.startsWith('https://') ? 'https' : 'http',
          targetUrl: h.serviceUrl,
          hostnameId: h.id,
          tunnelId: h.tunnelId,
        });
      }
    }
  }
  return suggestions;
}
