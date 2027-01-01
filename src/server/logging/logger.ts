import crypto from 'node:crypto';
import { getDb } from '@/server/database/client';
import {
  applicationLogs,
  auditLogs,
  authenticationLogs,
  connectorLogs,
  installationLogs,
  processLogs,
  securityLogs,
  systemEvents,
} from '@/server/database/schema';
import { redactStringSecrets, redactValue } from '@/server/security/redaction';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export function logApplication(params: {
  level?: LogLevel;
  category?: string;
  source?: string;
  correlationId?: string;
  message: string;
  metadata?: unknown;
}): void {
  try {
    const db = getDb();
    db.insert(applicationLogs)
      .values({
        id: crypto.randomUUID(),
        level: params.level ?? 'info',
        category: params.category ?? 'app',
        source: params.source ?? 'web',
        correlationId: params.correlationId ?? null,
        message: redactStringSecrets(params.message),
        metadataJson: params.metadata ? JSON.stringify(redactValue(params.metadata)) : null,
      })
      .run();
  } catch {
    // Avoid throwing from diagnostic logging paths
  }
}

/**
 * Security audit log writer. When `failClosed` is true, errors propagate so
 * mandatory audited operations fail closed rather than running unaudited.
 */
export function logAudit(params: {
  userId?: string | null;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  outcome?: 'success' | 'denied' | 'failed';
  ipAddress?: string | null;
  correlationId?: string | null;
  metadata?: unknown;
  failClosed?: boolean;
}): void {
  try {
    const db = getDb();
    db.insert(auditLogs)
      .values({
        id: crypto.randomUUID(),
        userId: params.userId ?? null,
        action: params.action,
        resourceType: params.resourceType,
        resourceId: params.resourceId ?? null,
        outcome: params.outcome ?? 'success',
        ipAddress: params.ipAddress ?? null,
        correlationId: params.correlationId ?? null,
        metadataJson: params.metadata ? JSON.stringify(redactValue(params.metadata)) : null,
      })
      .run();
  } catch (err) {
    if (params.failClosed) {
      throw new Error(`Mandatory audit logging failed for "${params.action}": ${(err as Error).message}`);
    }
  }
}

export function logAuthEvent(params: {
  userId?: string | null;
  email?: string | null;
  eventType: string;
  ipAddress?: string | null;
  userAgent?: string | null;
  reason?: string | null;
}): void {
  try {
    const db = getDb();
    db.insert(authenticationLogs)
      .values({
        id: crypto.randomUUID(),
        userId: params.userId ?? null,
        email: params.email ?? null,
        eventType: params.eventType,
        ipAddress: params.ipAddress ?? null,
        userAgent: params.userAgent ? params.userAgent.slice(0, 512) : null,
        reason: params.reason ? redactStringSecrets(params.reason) : null,
      })
      .run();
  } catch {
    // non-fatal
  }
}

export function logSecurityEvent(params: {
  severity?: 'info' | 'warn' | 'high' | 'critical';
  eventType: string;
  source?: string;
  ipAddress?: string | null;
  message: string;
  metadata?: unknown;
}): void {
  try {
    const db = getDb();
    db.insert(securityLogs)
      .values({
        id: crypto.randomUUID(),
        severity: params.severity ?? 'warn',
        eventType: params.eventType,
        source: params.source ?? 'web',
        ipAddress: params.ipAddress ?? null,
        message: redactStringSecrets(params.message),
        metadataJson: params.metadata ? JSON.stringify(redactValue(params.metadata)) : null,
      })
      .run();
  } catch {
    // non-fatal
  }
}

export function logConnector(params: {
  connectorServiceId?: string | null;
  tunnelId?: string | null;
  stream?: 'stdout' | 'stderr' | 'system';
  level?: LogLevel;
  message: string;
}): void {
  try {
    const db = getDb();
    db.insert(connectorLogs)
      .values({
        id: crypto.randomUUID(),
        connectorServiceId: params.connectorServiceId ?? null,
        tunnelId: params.tunnelId ?? null,
        stream: params.stream ?? 'stdout',
        level: params.level ?? 'info',
        message: redactStringSecrets(params.message).slice(0, 8192),
      })
      .run();
  } catch {
    // non-fatal
  }
}

export function logInstallation(params: {
  component?: string;
  action: string;
  status: 'started' | 'success' | 'failed';
  message: string;
  details?: unknown;
}): void {
  try {
    const db = getDb();
    db.insert(installationLogs)
      .values({
        id: crypto.randomUUID(),
        component: params.component ?? 'cloudflared',
        action: params.action,
        status: params.status,
        message: redactStringSecrets(params.message),
        detailsJson: params.details ? JSON.stringify(redactValue(params.details)) : null,
      })
      .run();
  } catch {
    // non-fatal
  }
}

export function logProcess(params: {
  processName: string;
  stream?: 'stdout' | 'stderr' | 'system';
  level?: LogLevel;
  message: string;
}): void {
  try {
    const db = getDb();
    db.insert(processLogs)
      .values({
        id: crypto.randomUUID(),
        processName: params.processName,
        stream: params.stream ?? 'stdout',
        level: params.level ?? 'info',
        message: redactStringSecrets(params.message).slice(0, 8192),
      })
      .run();
  } catch {
    // non-fatal
  }
}

export function logSystemEvent(params: {
  eventType: string;
  source?: string;
  severity?: 'info' | 'warn' | 'error';
  message: string;
  metadata?: unknown;
}): void {
  try {
    const db = getDb();
    db.insert(systemEvents)
      .values({
        id: crypto.randomUUID(),
        eventType: params.eventType,
        source: params.source ?? 'system',
        severity: params.severity ?? 'info',
        message: redactStringSecrets(params.message),
        metadataJson: params.metadata ? JSON.stringify(redactValue(params.metadata)) : null,
      })
      .run();
  } catch {
    // non-fatal
  }
}
