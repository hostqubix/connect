import { sql } from 'drizzle-orm';
import {
  index,
  integer,
  real,
  sqliteTable,
  text,
} from 'drizzle-orm/sqlite-core';
import { cloudflareAccounts, cloudflareTunnels, tunnelHostnames } from './cloudflare';
import { cloudflaredServices } from './infrastructure';
import { projects, projectServices } from './projects';

const nowIso = sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`;

export const healthMonitors = sqliteTable(
  'health_monitors',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    description: text('description'),
    projectId: text('project_id').references(() => projects.id, { onDelete: 'set null' }),
    projectServiceId: text('project_service_id').references(() => projectServices.id, {
      onDelete: 'set null',
    }),
    cloudflareAccountId: text('cloudflare_account_id').references(() => cloudflareAccounts.id, {
      onDelete: 'set null',
    }),
    tunnelId: text('tunnel_id').references(() => cloudflareTunnels.id, { onDelete: 'set null' }),
    hostnameId: text('hostname_id').references(() => tunnelHostnames.id, { onDelete: 'set null' }),
    connectorId: text('connector_id').references(() => cloudflaredServices.id, {
      onDelete: 'set null',
    }),
    monitorType: text('monitor_type').notNull(), // http | https | tcp | dns | tls | icmp | process | tunnel | gateway
    targetUrl: text('target_url'),
    targetHost: text('target_host'),
    targetPort: integer('target_port'),
    requestMethod: text('request_method').notNull().default('GET'),
    encryptedRequestHeaders: text('encrypted_request_headers'),
    encryptedRequestBody: text('encrypted_request_body'),
    expectedStatusCodes: text('expected_status_codes').notNull().default('[200,201,204,301,302]'),
    expectedHeaders: text('expected_headers'),
    responseAssertions: text('response_assertions'),
    responseTimeThresholdMs: integer('response_time_threshold_ms').notNull().default(5000),
    timeoutMs: integer('timeout_ms').notNull().default(10000),
    intervalSeconds: integer('interval_seconds').notNull().default(60),
    retryCount: integer('retry_count').notNull().default(1),
    retryDelayMs: integer('retry_delay_ms').notNull().default(1000),
    failureThreshold: integer('failure_threshold').notNull().default(2),
    recoveryThreshold: integer('recovery_threshold').notNull().default(2),
    followRedirects: integer('follow_redirects', { mode: 'boolean' }).notNull().default(true),
    verifyTls: integer('verify_tls', { mode: 'boolean' }).notNull().default(true),
    captureResponse: integer('capture_response', { mode: 'boolean' }).notNull().default(true),
    captureLimitBytes: integer('capture_limit_bytes').notNull().default(32768),
    stateChangingApproved: integer('state_changing_approved', { mode: 'boolean' })
      .notNull()
      .default(false),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
    currentStatus: text('current_status').notNull().default('unknown'), // unknown | up | degraded | down | paused
    consecutiveFailures: integer('consecutive_failures').notNull().default(0),
    consecutiveSuccesses: integer('consecutive_successes').notNull().default(0),
    lastCheckedAt: text('last_checked_at'),
    lastSuccessAt: text('last_success_at'),
    lastFailureAt: text('last_failure_at'),
    nextCheckAt: text('next_check_at'),
    createdAt: text('created_at').notNull().default(nowIso),
    updatedAt: text('updated_at').notNull().default(nowIso),
  },
  (t) => [
    index('health_monitors_enabled_next_idx').on(t.enabled, t.nextCheckAt),
    index('health_monitors_status_idx').on(t.currentStatus),
  ],
);

export const healthCheckResults = sqliteTable(
  'health_check_results',
  {
    id: text('id').primaryKey(),
    monitorId: text('monitor_id')
      .notNull()
      .references(() => healthMonitors.id, { onDelete: 'cascade' }),
    executionId: text('execution_id').notNull(),
    correlationId: text('correlation_id'),
    checkType: text('check_type').notNull(),
    targetUrl: text('target_url'),
    requestMethod: text('request_method'),
    sanitizedRequestHeaders: text('sanitized_request_headers'),
    sanitizedRequestBody: text('sanitized_request_body'),
    responseStatusCode: integer('response_status_code'),
    sanitizedResponseHeaders: text('sanitized_response_headers'),
    sanitizedResponseBody: text('sanitized_response_body'),
    responseContentType: text('response_content_type'),
    responseSizeBytes: integer('response_size_bytes'),
    responseBodyTruncated: integer('response_body_truncated', { mode: 'boolean' })
      .notNull()
      .default(false),
    resolvedIpAddress: text('resolved_ip_address'),
    dnsDurationMs: real('dns_duration_ms'),
    connectionDurationMs: real('connection_duration_ms'),
    tlsDurationMs: real('tls_duration_ms'),
    timeToFirstByteMs: real('time_to_first_byte_ms'),
    downloadDurationMs: real('download_duration_ms'),
    totalDurationMs: real('total_duration_ms'),
    tlsCertificateMetadata: text('tls_certificate_metadata'),
    redirectChain: text('redirect_chain'),
    assertionResults: text('assertion_results'),
    status: text('status').notNull(), // up | degraded | down | timeout | error
    attemptNumber: integer('attempt_number').notNull().default(1),
    errorCode: text('error_code'),
    errorMessage: text('error_message'),
    startedAt: text('started_at').notNull(),
    completedAt: text('completed_at').notNull(),
    createdAt: text('created_at').notNull().default(nowIso),
  },
  (t) => [
    index('hc_results_monitor_created_idx').on(t.monitorId, t.createdAt),
    index('hc_results_status_idx').on(t.status, t.createdAt),
  ],
);

export const healthCheckAttempts = sqliteTable(
  'health_check_attempts',
  {
    id: text('id').primaryKey(),
    resultId: text('result_id')
      .notNull()
      .references(() => healthCheckResults.id, { onDelete: 'cascade' }),
    attemptNumber: integer('attempt_number').notNull(),
    status: text('status').notNull(),
    durationMs: real('duration_ms'),
    errorCode: text('error_code'),
    errorMessage: text('error_message'),
    startedAt: text('started_at').notNull(),
    completedAt: text('completed_at').notNull(),
  },
  (t) => [index('hc_attempts_result_idx').on(t.resultId)],
);

export const healthStatusEvents = sqliteTable(
  'health_status_events',
  {
    id: text('id').primaryKey(),
    monitorId: text('monitor_id')
      .notNull()
      .references(() => healthMonitors.id, { onDelete: 'cascade' }),
    previousStatus: text('previous_status').notNull(),
    newStatus: text('new_status').notNull(),
    triggerResultId: text('trigger_result_id').references(() => healthCheckResults.id, {
      onDelete: 'set null',
    }),
    reason: text('reason'),
    createdAt: text('created_at').notNull().default(nowIso),
  },
  (t) => [index('hc_status_events_monitor_idx').on(t.monitorId, t.createdAt)],
);

export const healthIncidents = sqliteTable(
  'health_incidents',
  {
    id: text('id').primaryKey(),
    monitorId: text('monitor_id')
      .notNull()
      .references(() => healthMonitors.id, { onDelete: 'cascade' }),
    status: text('status').notNull().default('open'), // open | acknowledged | resolved
    severity: text('severity').notNull().default('critical'), // warning | critical
    failureReason: text('failure_reason'),
    failureCount: integer('failure_count').notNull().default(1),
    recoveryCount: integer('recovery_count').notNull().default(0),
    triggerResultId: text('trigger_result_id').references(() => healthCheckResults.id, {
      onDelete: 'set null',
    }),
    startedAt: text('started_at').notNull(),
    acknowledgedAt: text('acknowledged_at'),
    acknowledgedBy: text('acknowledged_by'),
    resolvedAt: text('resolved_at'),
    downtimeDurationMs: integer('downtime_duration_ms'),
    notes: text('notes'),
    createdAt: text('created_at').notNull().default(nowIso),
    updatedAt: text('updated_at').notNull().default(nowIso),
  },
  (t) => [
    index('hc_incidents_monitor_status_idx').on(t.monitorId, t.status),
    index('hc_incidents_started_idx').on(t.startedAt),
  ],
);

export const healthMonitorStatistics = sqliteTable(
  'health_monitor_statistics',
  {
    id: text('id').primaryKey(),
    monitorId: text('monitor_id')
      .notNull()
      .references(() => healthMonitors.id, { onDelete: 'cascade' }),
    period: text('period').notNull(), // 24h | 7d | 30d | all
    totalChecks: integer('total_checks').notNull().default(0),
    successfulChecks: integer('successful_checks').notNull().default(0),
    failedChecks: integer('failed_checks').notNull().default(0),
    observedUptimePercent: real('observed_uptime_percent'),
    avgDurationMs: real('avg_duration_ms'),
    minDurationMs: real('min_duration_ms'),
    maxDurationMs: real('max_duration_ms'),
    medianDurationMs: real('median_duration_ms'),
    p95DurationMs: real('p95_duration_ms'),
    p99DurationMs: real('p99_duration_ms'),
    incidentCount: integer('incident_count').notNull().default(0),
    totalDowntimeMs: integer('total_downtime_ms').notNull().default(0),
    computedAt: text('computed_at').notNull().default(nowIso),
  },
  (t) => [index('hc_stats_monitor_period_idx').on(t.monitorId, t.period)],
);
