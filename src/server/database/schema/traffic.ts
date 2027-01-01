import { sql } from 'drizzle-orm';
import {
  blob,
  index,
  integer,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';
import { cloudflareAccounts, cloudflareTunnels, tunnelHostnames } from './cloudflare';
import { cloudflaredServices, gatewayInstances, gatewayRoutes } from './infrastructure';
import { projects } from './projects';

const nowIso = sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`;

export const trafficCapturePolicies = sqliteTable('traffic_capture_policies', {
  id: text('id').primaryKey(),
  name: text('name').notNull().unique(),
  description: text('description'),
  mode: text('mode').notNull().default('metadata_and_headers'), // disabled | metadata_only | metadata_and_headers | request_body | response_body | request_and_response
  maxRequestBodyBytes: integer('max_request_body_bytes').notNull().default(65536),
  maxResponseBodyBytes: integer('max_response_body_bytes').notNull().default(65536),
  allowedContentTypesJson: text('allowed_content_types_json').notNull().default('[]'),
  excludedContentTypesJson: text('excluded_content_types_json').notNull().default('[]'),
  excludedPathsJson: text('excluded_paths_json').notNull().default('[]'),
  excludedMethodsJson: text('excluded_methods_json').notNull().default('[]'),
  sensitiveHeaderNamesJson: text('sensitive_header_names_json').notNull().default('[]'),
  sensitiveFieldNamesJson: text('sensitive_field_names_json').notNull().default('[]'),
  samplingRate: real('sampling_rate').notNull().default(1.0),
  retentionDays: integer('retention_days').notNull().default(7),
  anonymizeClientIp: integer('anonymize_client_ip', { mode: 'boolean' }).notNull().default(false),
  errorOnlyPayloads: integer('error_only_payloads', { mode: 'boolean' }).notNull().default(false),
  isDefault: integer('is_default', { mode: 'boolean' }).notNull().default(false),
  createdAt: text('created_at').notNull().default(nowIso),
  updatedAt: text('updated_at').notNull().default(nowIso),
});

export const trafficRequests = sqliteTable(
  'traffic_requests',
  {
    id: text('id').primaryKey(),
    requestId: text('request_id').notNull(),
    correlationId: text('correlation_id'),
    traceId: text('trace_id'),
    cloudflareAccountId: text('cloudflare_account_id').references(() => cloudflareAccounts.id, {
      onDelete: 'set null',
    }),
    tunnelId: text('tunnel_id').references(() => cloudflareTunnels.id, { onDelete: 'set null' }),
    hostnameId: text('hostname_id').references(() => tunnelHostnames.id, { onDelete: 'set null' }),
    connectorId: text('connector_id').references(() => cloudflaredServices.id, {
      onDelete: 'set null',
    }),
    projectId: text('project_id').references(() => projects.id, { onDelete: 'set null' }),
    gatewayRouteId: text('gateway_route_id').references(() => gatewayRoutes.id, {
      onDelete: 'set null',
    }),
    gatewayInstanceId: text('gateway_instance_id').references(() => gatewayInstances.id, {
      onDelete: 'set null',
    }),
    method: text('method').notNull(),
    protocol: text('protocol').notNull().default('http'),
    httpVersion: text('http_version').notNull().default('1.1'),
    hostname: text('hostname').notNull(),
    path: text('path').notNull(),
    sanitizedUrl: text('sanitized_url').notNull(),
    sanitizedQuery: text('sanitized_query'),
    sanitizedRequestHeaders: text('sanitized_request_headers'),
    requestBodyReference: text('request_body_reference'),
    requestContentType: text('request_content_type'),
    requestSizeBytes: integer('request_size_bytes').notNull().default(0),
    requestBodyCaptured: integer('request_body_captured', { mode: 'boolean' })
      .notNull()
      .default(false),
    requestBodyTruncated: integer('request_body_truncated', { mode: 'boolean' })
      .notNull()
      .default(false),
    responseStatus: integer('response_status'),
    sanitizedResponseHeaders: text('sanitized_response_headers'),
    responseBodyReference: text('response_body_reference'),
    responseContentType: text('response_content_type'),
    responseSizeBytes: integer('response_size_bytes').notNull().default(0),
    responseBodyCaptured: integer('response_body_captured', { mode: 'boolean' })
      .notNull()
      .default(false),
    responseBodyTruncated: integer('response_body_truncated', { mode: 'boolean' })
      .notNull()
      .default(false),
    clientIpMetadata: text('client_ip_metadata'),
    userAgent: text('user_agent'),
    sanitizedReferrer: text('sanitized_referrer'),
    cloudflareRayId: text('cloudflare_ray_id'),
    cloudflareCountry: text('cloudflare_country'),
    originUrl: text('origin_url'),
    originStatus: integer('origin_status'),
    connectionDurationMs: real('connection_duration_ms'),
    timeToFirstByteMs: real('time_to_first_byte_ms'),
    originDurationMs: real('origin_duration_ms'),
    gatewayDurationMs: real('gateway_duration_ms'),
    totalDurationMs: real('total_duration_ms'),
    status: text('status').notNull().default('received'), // received | forwarding | responded | completed | failed | timeout | aborted | rejected
    errorCode: text('error_code'),
    errorMessage: text('error_message'),
    receivedAt: text('received_at').notNull(),
    forwardedAt: text('forwarded_at'),
    responseStartedAt: text('response_started_at'),
    completedAt: text('completed_at'),
    createdAt: text('created_at').notNull().default(nowIso),
  },
  (t) => [
    index('traffic_req_created_idx').on(t.createdAt),
    index('traffic_req_hostname_created_idx').on(t.hostname, t.createdAt),
    index('traffic_req_status_created_idx').on(t.responseStatus, t.createdAt),
    index('traffic_req_method_idx').on(t.method),
    index('traffic_req_tunnel_idx').on(t.tunnelId, t.createdAt),
    index('traffic_req_project_idx').on(t.projectId, t.createdAt),
    index('traffic_req_corr_idx').on(t.correlationId),
    index('traffic_req_ray_idx').on(t.cloudflareRayId),
  ],
);

export const trafficPayloads = sqliteTable(
  'traffic_payloads',
  {
    id: text('id').primaryKey(),
    trafficRequestId: text('traffic_request_id')
      .notNull()
      .references(() => trafficRequests.id, { onDelete: 'cascade' }),
    payloadType: text('payload_type').notNull(), // request | response
    contentType: text('content_type'),
    contentEncoding: text('content_encoding'),
    originalSizeBytes: integer('original_size_bytes').notNull().default(0),
    capturedSizeBytes: integer('captured_size_bytes').notNull().default(0),
    storageType: text('storage_type').notNull().default('sqlite_blob'), // sqlite_blob | filesystem | omitted
    encryptedPayload: blob('encrypted_payload', { mode: 'buffer' }),
    storageReference: text('storage_reference'),
    compressionType: text('compression_type').notNull().default('none'), // none | gzip
    encryptionKeyId: text('encryption_key_id'),
    isTruncated: integer('is_truncated', { mode: 'boolean' }).notNull().default(false),
    isRedacted: integer('is_redacted', { mode: 'boolean' }).notNull().default(false),
    captureStatus: text('capture_status').notNull().default('captured'), // captured | omitted | truncated | excluded
    checksum: text('checksum'),
    createdAt: text('created_at').notNull().default(nowIso),
    expiresAt: text('expires_at'),
  },
  (t) => [
    index('traffic_payloads_req_idx').on(t.trafficRequestId),
    index('traffic_payloads_expires_idx').on(t.expiresAt),
  ],
);

export const trafficMinuteStatistics = sqliteTable(
  'traffic_minute_statistics',
  {
    id: text('id').primaryKey(),
    bucketStart: text('bucket_start').notNull(),
    hostname: text('hostname').notNull().default('__all__'),
    tunnelId: text('tunnel_id'),
    projectId: text('project_id'),
    totalRequests: integer('total_requests').notNull().default(0),
    successCount: integer('success_count').notNull().default(0),
    clientErrorCount: integer('client_error_count').notNull().default(0),
    serverErrorCount: integer('server_error_count').notNull().default(0),
    failedCount: integer('failed_count').notNull().default(0),
    bytesIn: integer('bytes_in').notNull().default(0),
    bytesOut: integer('bytes_out').notNull().default(0),
    avgDurationMs: real('avg_duration_ms'),
    p95DurationMs: real('p95_duration_ms'),
    createdAt: text('created_at').notNull().default(nowIso),
  },
  (t) => [uniqueIndex('traffic_min_stats_bucket_host_idx').on(t.bucketStart, t.hostname)],
);

export const trafficHourlyStatistics = sqliteTable(
  'traffic_hourly_statistics',
  {
    id: text('id').primaryKey(),
    bucketStart: text('bucket_start').notNull(),
    hostname: text('hostname').notNull().default('__all__'),
    totalRequests: integer('total_requests').notNull().default(0),
    successCount: integer('success_count').notNull().default(0),
    clientErrorCount: integer('client_error_count').notNull().default(0),
    serverErrorCount: integer('server_error_count').notNull().default(0),
    failedCount: integer('failed_count').notNull().default(0),
    bytesIn: integer('bytes_in').notNull().default(0),
    bytesOut: integer('bytes_out').notNull().default(0),
    avgDurationMs: real('avg_duration_ms'),
    p95DurationMs: real('p95_duration_ms'),
    createdAt: text('created_at').notNull().default(nowIso),
  },
  (t) => [uniqueIndex('traffic_hr_stats_bucket_host_idx').on(t.bucketStart, t.hostname)],
);

export const trafficDailyStatistics = sqliteTable(
  'traffic_daily_statistics',
  {
    id: text('id').primaryKey(),
    bucketStart: text('bucket_start').notNull(),
    hostname: text('hostname').notNull().default('__all__'),
    totalRequests: integer('total_requests').notNull().default(0),
    successCount: integer('success_count').notNull().default(0),
    clientErrorCount: integer('client_error_count').notNull().default(0),
    serverErrorCount: integer('server_error_count').notNull().default(0),
    failedCount: integer('failed_count').notNull().default(0),
    bytesIn: integer('bytes_in').notNull().default(0),
    bytesOut: integer('bytes_out').notNull().default(0),
    avgDurationMs: real('avg_duration_ms'),
    p95DurationMs: real('p95_duration_ms'),
    createdAt: text('created_at').notNull().default(nowIso),
  },
  (t) => [uniqueIndex('traffic_day_stats_bucket_host_idx').on(t.bucketStart, t.hostname)],
);
