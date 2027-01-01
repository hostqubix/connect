import crypto from 'node:crypto';
import { eq, gte } from 'drizzle-orm';
import { DEFAULT_CAPTURE_LIMIT_BYTES } from '@/config/constants';
import { ensureDatabaseReady } from '@/server/database/migrate';
import {
  trafficCapturePolicies,
  trafficDailyStatistics,
  trafficHourlyStatistics,
  trafficMinuteStatistics,
  trafficPayloads,
  trafficRequests,
} from '@/server/database/schema';
import { decryptBuffer, encryptBuffer } from '@/server/encryption/service';
import {
  redactBodyByContentType,
  shouldExcludePathFromBodyCapture,
} from '@/server/security/redaction';

export type CapturePolicy = typeof trafficCapturePolicies.$inferSelect;

export function getEffectiveCapturePolicy(policyId?: string | null): CapturePolicy | null {
  const { db } = ensureDatabaseReady();
  if (policyId) {
    const row = db
      .select()
      .from(trafficCapturePolicies)
      .where(eq(trafficCapturePolicies.id, policyId))
      .get();
    if (row) return row;
  }
  return (
    db
      .select()
      .from(trafficCapturePolicies)
      .where(eq(trafficCapturePolicies.isDefault, true))
      .get() ?? null
  );
}

export function shouldCaptureBody(
  policy: CapturePolicy | null,
  kind: 'request' | 'response',
  pathname: string,
  method: string,
  statusCode?: number | null,
): boolean {
  if (!policy) return false;
  if (policy.mode === 'disabled' || policy.mode === 'metadata_only' || policy.mode === 'metadata_and_headers') {
    return false;
  }
  if (kind === 'request' && policy.mode !== 'request_body' && policy.mode !== 'request_and_response') {
    return false;
  }
  if (kind === 'response' && policy.mode !== 'response_body' && policy.mode !== 'request_and_response') {
    return false;
  }
  if (policy.errorOnlyPayloads && (statusCode === undefined || statusCode === null || statusCode < 400)) {
    return false;
  }

  const excludedMethods = JSON.parse(policy.excludedMethodsJson || '[]') as string[];
  if (excludedMethods.some((m) => m.toUpperCase() === method.toUpperCase())) return false;

  const excludedPaths = JSON.parse(policy.excludedPathsJson || '[]') as string[];
  if (shouldExcludePathFromBodyCapture(pathname, excludedPaths)) return false;

  if (policy.samplingRate < 1.0 && Math.random() > policy.samplingRate) {
    return false;
  }
  return true;
}

export function storeEncryptedTrafficPayload(params: {
  trafficRequestId: string;
  payloadType: 'request' | 'response';
  rawBuffer: Buffer;
  originalSizeBytes: number;
  contentType: string | null;
  contentEncoding: string | null;
  maxBytes?: number;
  extraFieldNames?: string[];
  retentionDays?: number;
}): {
  payloadId: string;
  captured: boolean;
  truncated: boolean;
  captureStatus: 'captured' | 'omitted' | 'truncated';
} {
  const limit = params.maxBytes ?? DEFAULT_CAPTURE_LIMIT_BYTES;
  const truncated = params.originalSizeBytes > limit;
  const slice = truncated ? params.rawBuffer.subarray(0, limit) : params.rawBuffer;

  const redacted = redactBodyByContentType(slice.toString('utf8'), params.contentType, {
    extraFieldNames: params.extraFieldNames,
  });

  const payloadId = crypto.randomUUID();
  const expiresAt = new Date(
    Date.now() + (params.retentionDays ?? 7) * 86_400_000,
  ).toISOString();

  const { db } = ensureDatabaseReady();

  if (redacted.body === null) {
    db.insert(trafficPayloads)
      .values({
        id: payloadId,
        trafficRequestId: params.trafficRequestId,
        payloadType: params.payloadType,
        contentType: params.contentType,
        contentEncoding: params.contentEncoding,
        originalSizeBytes: params.originalSizeBytes,
        capturedSizeBytes: 0,
        storageType: 'omitted',
        isTruncated: truncated,
        isRedacted: redacted.isRedacted,
        captureStatus: 'omitted',
        expiresAt,
      })
      .run();
    return { payloadId, captured: false, truncated, captureStatus: 'omitted' };
  }

  const bodyBuf = Buffer.from(redacted.body, 'utf8');
  const checksum = crypto.createHash('sha256').update(bodyBuf).digest('hex');
  const { envelope, keyId } = encryptBuffer(bodyBuf, {
    aad: `traffic_payloads:${params.trafficRequestId}:${params.payloadType}`,
  });

  db.insert(trafficPayloads)
    .values({
      id: payloadId,
      trafficRequestId: params.trafficRequestId,
      payloadType: params.payloadType,
      contentType: params.contentType,
      contentEncoding: params.contentEncoding,
      originalSizeBytes: params.originalSizeBytes,
      capturedSizeBytes: bodyBuf.length,
      storageType: 'sqlite_blob',
      encryptedPayload: envelope,
      compressionType: 'none',
      encryptionKeyId: keyId,
      isTruncated: truncated,
      isRedacted: redacted.isRedacted,
      captureStatus: truncated ? 'truncated' : 'captured',
      checksum,
      expiresAt,
    })
    .run();

  return {
    payloadId,
    captured: true,
    truncated,
    captureStatus: truncated ? 'truncated' : 'captured',
  };
}

export function readDecryptedTrafficPayload(payloadId: string): string | null {
  const { db } = ensureDatabaseReady();
  const row = db
    .select()
    .from(trafficPayloads)
    .where(eq(trafficPayloads.id, payloadId))
    .get();
  if (!row || !row.encryptedPayload) return null;
  const decrypted = decryptBuffer(row.encryptedPayload, {
    aad: `traffic_payloads:${row.trafficRequestId}:${row.payloadType}`,
    expectedKeyId: row.encryptionKeyId ?? undefined,
  });
  return decrypted.toString('utf8');
}

export function aggregateRecentTrafficStatistics(lookbackMinutes = 60): {
  minuteBuckets: number;
  hourlyBuckets: number;
  dailyBuckets: number;
} {
  const { db } = ensureDatabaseReady();
  const sinceIso = new Date(Date.now() - lookbackMinutes * 60_000).toISOString();
  const rows = db
    .select()
    .from(trafficRequests)
    .where(gte(trafficRequests.createdAt, sinceIso))
    .all();

  type BucketAcc = {
    total: number;
    success: number;
    clientErr: number;
    serverErr: number;
    failed: number;
    bytesIn: number;
    bytesOut: number;
    durations: number[];
  };

  const add = (map: Map<string, BucketAcc>, key: string, r: typeof trafficRequests.$inferSelect) => {
    let acc = map.get(key);
    if (!acc) {
      acc = {
        total: 0,
        success: 0,
        clientErr: 0,
        serverErr: 0,
        failed: 0,
        bytesIn: 0,
        bytesOut: 0,
        durations: [],
      };
      map.set(key, acc);
    }
    acc.total++;
    const code = r.responseStatus ?? 0;
    if (code >= 200 && code < 400) acc.success++;
    else if (code >= 400 && code < 500) acc.clientErr++;
    else if (code >= 500) acc.serverErr++;
    else acc.failed++;
    acc.bytesIn += r.requestSizeBytes ?? 0;
    acc.bytesOut += r.responseSizeBytes ?? 0;
    if (typeof r.totalDurationMs === 'number') acc.durations.push(r.totalDurationMs);
  };

  const minMap = new Map<string, BucketAcc>();
  const hrMap = new Map<string, BucketAcc>();
  const dayMap = new Map<string, BucketAcc>();

  for (const r of rows) {
    const minKey = r.createdAt.slice(0, 16) + ':00.000Z';
    const hrKey = r.createdAt.slice(0, 13) + ':00:00.000Z';
    const dayKey = r.createdAt.slice(0, 10) + 'T00:00:00.000Z';
    add(minMap, `${minKey}|__all__`, r);
    add(minMap, `${minKey}|${r.hostname}`, r);
    add(hrMap, `${hrKey}|__all__`, r);
    add(dayMap, `${dayKey}|__all__`, r);
  }

  const computeAvg = (d: number[]) =>
    d.length ? Number((d.reduce((a, b) => a + b, 0) / d.length).toFixed(2)) : null;
  const computeP95 = (d: number[]) => {
    if (!d.length) return null;
    const s = [...d].sort((a, b) => a - b);
    return s[Math.max(0, Math.ceil(0.95 * s.length) - 1)] ?? null;
  };

  for (const [k, acc] of minMap) {
    const [bucketStart, hostname] = k.split('|');
    if (!bucketStart || !hostname) continue;
    db.insert(trafficMinuteStatistics)
      .values({
        id: crypto.randomUUID(),
        bucketStart,
        hostname,
        totalRequests: acc.total,
        successCount: acc.success,
        clientErrorCount: acc.clientErr,
        serverErrorCount: acc.serverErr,
        failedCount: acc.failed,
        bytesIn: acc.bytesIn,
        bytesOut: acc.bytesOut,
        avgDurationMs: computeAvg(acc.durations),
        p95DurationMs: computeP95(acc.durations),
      })
      .onConflictDoUpdate({
        target: [trafficMinuteStatistics.bucketStart, trafficMinuteStatistics.hostname],
        set: {
          totalRequests: acc.total,
          successCount: acc.success,
          clientErrorCount: acc.clientErr,
          serverErrorCount: acc.serverErr,
          failedCount: acc.failed,
          bytesIn: acc.bytesIn,
          bytesOut: acc.bytesOut,
          avgDurationMs: computeAvg(acc.durations),
          p95DurationMs: computeP95(acc.durations),
        },
      })
      .run();
  }

  for (const [k, acc] of hrMap) {
    const [bucketStart, hostname] = k.split('|');
    if (!bucketStart || !hostname) continue;
    db.insert(trafficHourlyStatistics)
      .values({
        id: crypto.randomUUID(),
        bucketStart,
        hostname,
        totalRequests: acc.total,
        successCount: acc.success,
        clientErrorCount: acc.clientErr,
        serverErrorCount: acc.serverErr,
        failedCount: acc.failed,
        bytesIn: acc.bytesIn,
        bytesOut: acc.bytesOut,
        avgDurationMs: computeAvg(acc.durations),
        p95DurationMs: computeP95(acc.durations),
      })
      .onConflictDoUpdate({
        target: [trafficHourlyStatistics.bucketStart, trafficHourlyStatistics.hostname],
        set: {
          totalRequests: acc.total,
          successCount: acc.success,
          clientErrorCount: acc.clientErr,
          serverErrorCount: acc.serverErr,
          failedCount: acc.failed,
          bytesIn: acc.bytesIn,
          bytesOut: acc.bytesOut,
          avgDurationMs: computeAvg(acc.durations),
          p95DurationMs: computeP95(acc.durations),
        },
      })
      .run();
  }

  for (const [k, acc] of dayMap) {
    const [bucketStart, hostname] = k.split('|');
    if (!bucketStart || !hostname) continue;
    db.insert(trafficDailyStatistics)
      .values({
        id: crypto.randomUUID(),
        bucketStart,
        hostname,
        totalRequests: acc.total,
        successCount: acc.success,
        clientErrorCount: acc.clientErr,
        serverErrorCount: acc.serverErr,
        failedCount: acc.failed,
        bytesIn: acc.bytesIn,
        bytesOut: acc.bytesOut,
        avgDurationMs: computeAvg(acc.durations),
        p95DurationMs: computeP95(acc.durations),
      })
      .onConflictDoUpdate({
        target: [trafficDailyStatistics.bucketStart, trafficDailyStatistics.hostname],
        set: {
          totalRequests: acc.total,
          successCount: acc.success,
          clientErrorCount: acc.clientErr,
          serverErrorCount: acc.serverErr,
          failedCount: acc.failed,
          bytesIn: acc.bytesIn,
          bytesOut: acc.bytesOut,
          avgDurationMs: computeAvg(acc.durations),
          p95DurationMs: computeP95(acc.durations),
        },
      })
      .run();
  }

  return {
    minuteBuckets: minMap.size,
    hourlyBuckets: hrMap.size,
    dailyBuckets: dayMap.size,
  };
}
