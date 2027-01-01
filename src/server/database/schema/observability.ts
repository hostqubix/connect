import { sql } from 'drizzle-orm';
import {
  index,
  integer,
  sqliteTable,
  text,
} from 'drizzle-orm/sqlite-core';
import { users } from './auth';
import { cloudflareAccounts, cloudflareConnections, cloudflareZones } from './cloudflare';

const nowIso = sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`;

export const apiRequestLogs = sqliteTable(
  'api_request_logs',
  {
    id: text('id').primaryKey(),
    requestId: text('request_id').notNull(),
    correlationId: text('correlation_id'),
    parentRequestId: text('parent_request_id'),
    userId: text('user_id').references(() => users.id, { onDelete: 'set null' }),
    connectionId: text('connection_id').references(() => cloudflareConnections.id, {
      onDelete: 'set null',
    }),
    cloudflareAccountId: text('cloudflare_account_id').references(() => cloudflareAccounts.id, {
      onDelete: 'set null',
    }),
    cloudflareZoneId: text('cloudflare_zone_id').references(() => cloudflareZones.id, {
      onDelete: 'set null',
    }),
    backgroundJobId: text('background_job_id'),
    synchronizationRunId: text('synchronization_run_id'),
    provider: text('provider').notNull().default('cloudflare'),
    operation: text('operation').notNull(),
    resourceType: text('resource_type'),
    resourceId: text('resource_id'),
    method: text('method').notNull(),
    baseUrl: text('base_url').notNull(),
    endpoint: text('endpoint').notNull(),
    sanitizedRequestUrl: text('sanitized_request_url').notNull(),
    sanitizedRequestHeaders: text('sanitized_request_headers'),
    sanitizedRequestQuery: text('sanitized_request_query'),
    sanitizedRequestBody: text('sanitized_request_body'),
    responseStatus: integer('response_status'),
    sanitizedResponseHeaders: text('sanitized_response_headers'),
    sanitizedResponseBody: text('sanitized_response_body'),
    requestSizeBytes: integer('request_size_bytes').notNull().default(0),
    responseSizeBytes: integer('response_size_bytes').notNull().default(0),
    durationMs: integer('duration_ms'),
    status: text('status').notNull().default('pending'), // pending | success | failed | timeout | cancelled | rate_limited | interrupted
    attemptCount: integer('attempt_count').notNull().default(0),
    isRateLimited: integer('is_rate_limited', { mode: 'boolean' }).notNull().default(false),
    errorCode: text('error_code'),
    errorMessage: text('error_message'),
    cloudflareErrors: text('cloudflare_errors'),
    cloudflareMessages: text('cloudflare_messages'),
    cloudflareRayId: text('cloudflare_ray_id'),
    rateLimitMetadata: text('rate_limit_metadata'),
    source: text('source').notNull().default('web'), // web | worker | cli | oauth | sync
    startedAt: text('started_at').notNull(),
    completedAt: text('completed_at'),
    createdAt: text('created_at').notNull().default(nowIso),
    updatedAt: text('updated_at').notNull().default(nowIso),
  },
  (t) => [
    index('api_req_logs_created_idx').on(t.createdAt),
    index('api_req_logs_status_idx').on(t.status, t.createdAt),
    index('api_req_logs_conn_idx').on(t.connectionId, t.createdAt),
    index('api_req_logs_corr_idx').on(t.correlationId),
    index('api_req_logs_operation_idx').on(t.operation),
  ],
);

export const apiRequestAttempts = sqliteTable(
  'api_request_attempts',
  {
    id: text('id').primaryKey(),
    apiRequestLogId: text('api_request_log_id')
      .notNull()
      .references(() => apiRequestLogs.id, { onDelete: 'cascade' }),
    attemptNumber: integer('attempt_number').notNull(),
    sanitizedRequestMetadata: text('sanitized_request_metadata'),
    responseStatus: integer('response_status'),
    sanitizedResponseMetadata: text('sanitized_response_metadata'),
    durationMs: integer('duration_ms'),
    retryReason: text('retry_reason'),
    retryDelayMs: integer('retry_delay_ms'),
    errorCode: text('error_code'),
    errorMessage: text('error_message'),
    startedAt: text('started_at').notNull(),
    completedAt: text('completed_at'),
  },
  (t) => [index('api_req_attempts_log_idx').on(t.apiRequestLogId, t.attemptNumber)],
);

export const applicationLogs = sqliteTable(
  'application_logs',
  {
    id: text('id').primaryKey(),
    level: text('level').notNull().default('info'), // debug | info | warn | error
    category: text('category').notNull().default('app'),
    source: text('source').notNull().default('web'),
    correlationId: text('correlation_id'),
    message: text('message').notNull(),
    metadataJson: text('metadata_json'),
    createdAt: text('created_at').notNull().default(nowIso),
  },
  (t) => [index('app_logs_created_level_idx').on(t.createdAt, t.level)],
);

export const auditLogs = sqliteTable(
  'audit_logs',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').references(() => users.id, { onDelete: 'set null' }),
    action: text('action').notNull(),
    resourceType: text('resource_type').notNull(),
    resourceId: text('resource_id'),
    outcome: text('outcome').notNull().default('success'), // success | denied | failed
    ipAddress: text('ip_address'),
    correlationId: text('correlation_id'),
    metadataJson: text('metadata_json'),
    createdAt: text('created_at').notNull().default(nowIso),
  },
  (t) => [index('audit_logs_created_idx').on(t.createdAt)],
);

export const authenticationLogs = sqliteTable(
  'authentication_logs',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').references(() => users.id, { onDelete: 'set null' }),
    email: text('email'),
    eventType: text('event_type').notNull(), // login_success | login_failed | logout | password_changed | totp_enabled | recovery_used | session_revoked | rate_limited
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    reason: text('reason'),
    createdAt: text('created_at').notNull().default(nowIso),
  },
  (t) => [index('auth_logs_created_idx').on(t.createdAt)],
);

export const securityLogs = sqliteTable(
  'security_logs',
  {
    id: text('id').primaryKey(),
    severity: text('severity').notNull().default('info'), // info | warn | high | critical
    eventType: text('event_type').notNull(),
    source: text('source').notNull().default('web'),
    ipAddress: text('ip_address'),
    message: text('message').notNull(),
    metadataJson: text('metadata_json'),
    createdAt: text('created_at').notNull().default(nowIso),
  },
  (t) => [index('security_logs_created_idx').on(t.createdAt)],
);

export const connectorLogs = sqliteTable(
  'connector_logs',
  {
    id: text('id').primaryKey(),
    connectorServiceId: text('connector_service_id'),
    tunnelId: text('tunnel_id'),
    stream: text('stream').notNull().default('stdout'),
    level: text('level').notNull().default('info'),
    message: text('message').notNull(),
    createdAt: text('created_at').notNull().default(nowIso),
  },
  (t) => [index('connector_logs_created_idx').on(t.createdAt)],
);

export const installationLogs = sqliteTable(
  'installation_logs',
  {
    id: text('id').primaryKey(),
    component: text('component').notNull().default('cloudflared'),
    action: text('action').notNull(), // detect | install | update | repair | uninstall | verify
    status: text('status').notNull(), // started | success | failed
    message: text('message').notNull(),
    detailsJson: text('details_json'),
    createdAt: text('created_at').notNull().default(nowIso),
  },
  (t) => [index('install_logs_created_idx').on(t.createdAt)],
);

export const systemEvents = sqliteTable(
  'system_events',
  {
    id: text('id').primaryKey(),
    eventType: text('event_type').notNull(),
    source: text('source').notNull().default('system'),
    severity: text('severity').notNull().default('info'),
    message: text('message').notNull(),
    metadataJson: text('metadata_json'),
    createdAt: text('created_at').notNull().default(nowIso),
  },
  (t) => [index('system_events_created_idx').on(t.createdAt)],
);

export const notifications = sqliteTable(
  'notifications',
  {
    id: text('id').primaryKey(),
    title: text('title').notNull(),
    message: text('message').notNull(),
    severity: text('severity').notNull().default('info'), // info | success | warning | error
    category: text('category').notNull().default('system'),
    resourceType: text('resource_type'),
    resourceId: text('resource_id'),
    dedupKey: text('dedup_key'),
    isRead: integer('is_read', { mode: 'boolean' }).notNull().default(false),
    readAt: text('read_at'),
    createdAt: text('created_at').notNull().default(nowIso),
  },
  (t) => [
    index('notifications_unread_idx').on(t.isRead, t.createdAt),
    index('notifications_dedup_idx').on(t.dedupKey, t.createdAt),
  ],
);

export const notificationChannels = sqliteTable('notification_channels', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  channelType: text('channel_type').notNull(), // in_app | smtp | webhook | desktop
  encryptedConfig: text('encrypted_config').notNull(),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
  lastTestedAt: text('last_tested_at'),
  lastError: text('last_error'),
  createdAt: text('created_at').notNull().default(nowIso),
  updatedAt: text('updated_at').notNull().default(nowIso),
});

export const notificationRules = sqliteTable('notification_rules', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  eventType: text('event_type').notNull(), // monitor_down | monitor_recovered | connector_disconnected | tunnel_degraded | gateway_unavailable | process_crash | storage_warning | sync_failed | tls_expiring
  channelId: text('channel_id')
    .notNull()
    .references(() => notificationChannels.id, { onDelete: 'cascade' }),
  cooldownSeconds: integer('cooldown_seconds').notNull().default(300),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
  createdAt: text('created_at').notNull().default(nowIso),
});

export const notificationDeliveries = sqliteTable(
  'notification_deliveries',
  {
    id: text('id').primaryKey(),
    notificationId: text('notification_id')
      .notNull()
      .references(() => notifications.id, { onDelete: 'cascade' }),
    channelId: text('channel_id')
      .notNull()
      .references(() => notificationChannels.id, { onDelete: 'cascade' }),
    status: text('status').notNull().default('pending'), // pending | sent | failed | skipped
    attempts: integer('attempts').notNull().default(0),
    errorMessage: text('error_message'),
    sentAt: text('sent_at'),
    createdAt: text('created_at').notNull().default(nowIso),
  },
  (t) => [index('notif_deliveries_notif_idx').on(t.notificationId)],
);

export const storageStatistics = sqliteTable('storage_statistics', {
  id: text('id').primaryKey(),
  category: text('category').notNull(),
  rowCount: integer('row_count').notNull().default(0),
  sizeBytes: integer('size_bytes').notNull().default(0),
  recordedAt: text('recorded_at').notNull().default(nowIso),
});

export const logRetentionPolicies = sqliteTable('log_retention_policies', {
  category: text('category').primaryKey(),
  retentionDays: integer('retention_days').notNull(),
  maxSizeBytes: integer('max_size_bytes'),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
  lastCleanupAt: text('last_cleanup_at'),
  lastDeletedCount: integer('last_deleted_count').notNull().default(0),
  updatedAt: text('updated_at').notNull().default(nowIso),
});

export const backups = sqliteTable('backups', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  filePath: text('file_path').notNull(),
  sizeBytes: integer('size_bytes').notNull().default(0),
  checksumSha256: text('checksum_sha256').notNull(),
  isEncrypted: integer('is_encrypted', { mode: 'boolean' }).notNull().default(false),
  includesPayloads: integer('includes_payloads', { mode: 'boolean' }).notNull().default(false),
  status: text('status').notNull().default('completed'), // completed | failed | verified | restored
  notes: text('notes'),
  createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: text('created_at').notNull().default(nowIso),
});

export const applicationLaunchHistory = sqliteTable('application_launch_history', {
  id: text('id').primaryKey(),
  version: text('version').notNull(),
  platform: text('platform').notNull(),
  arch: text('arch').notNull(),
  nodeVersion: text('node_version').notNull(),
  pid: integer('pid').notNull(),
  startedAt: text('started_at').notNull().default(nowIso),
  stoppedAt: text('stopped_at'),
  exitReason: text('exit_reason'),
});
