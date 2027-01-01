import { sql } from 'drizzle-orm';
import {
  index,
  integer,
  sqliteTable,
  text,
} from 'drizzle-orm/sqlite-core';
import { users } from './auth';
import { cloudflareTunnels, tunnelHostnames } from './cloudflare';
import { projects } from './projects';
import { trafficRequests } from './traffic';

const nowIso = sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`;

export const requestCollections = sqliteTable('request_collections', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  description: text('description'),
  createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: text('created_at').notNull().default(nowIso),
  updatedAt: text('updated_at').notNull().default(nowIso),
});

export const savedApiRequests = sqliteTable(
  'saved_api_requests',
  {
    id: text('id').primaryKey(),
    collectionId: text('collection_id').references(() => requestCollections.id, {
      onDelete: 'set null',
    }),
    name: text('name').notNull(),
    method: text('method').notNull().default('GET'),
    url: text('url').notNull(),
    queryParamsJson: text('query_params_json').notNull().default('[]'),
    headersJson: text('headers_json').notNull().default('[]'),
    bodyType: text('body_type').notNull().default('none'), // none | json | form | multipart | text
    bodyContent: text('body_content'),
    encryptedAuthConfig: text('encrypted_auth_config'),
    allowExternal: integer('allow_external', { mode: 'boolean' }).notNull().default(false),
    lastResponseStatus: integer('last_response_status'),
    lastDurationMs: integer('last_duration_ms'),
    lastExecutedAt: text('last_executed_at'),
    createdAt: text('created_at').notNull().default(nowIso),
    updatedAt: text('updated_at').notNull().default(nowIso),
  },
  (t) => [index('saved_api_requests_collection_idx').on(t.collectionId)],
);

export const apiRequestEnvironments = sqliteTable('api_request_environments', {
  id: text('id').primaryKey(),
  name: text('name').notNull().unique(),
  encryptedVariables: text('encrypted_variables').notNull(),
  isActive: integer('is_active', { mode: 'boolean' }).notNull().default(false),
  createdAt: text('created_at').notNull().default(nowIso),
  updatedAt: text('updated_at').notNull().default(nowIso),
});

export const requestReplays = sqliteTable(
  'request_replays',
  {
    id: text('id').primaryKey(),
    sourceTrafficRequestId: text('source_traffic_request_id').references(() => trafficRequests.id, {
      onDelete: 'set null',
    }),
    targetOriginUrl: text('target_origin_url').notNull(),
    method: text('method').notNull(),
    path: text('path').notNull(),
    sanitizedHeaders: text('sanitized_headers'),
    sanitizedBody: text('sanitized_body'),
    responseStatus: integer('response_status'),
    sanitizedResponseHeaders: text('sanitized_response_headers'),
    sanitizedResponseBody: text('sanitized_response_body'),
    durationMs: integer('duration_ms'),
    status: text('status').notNull().default('completed'), // completed | failed
    errorMessage: text('error_message'),
    executedBy: text('executed_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: text('created_at').notNull().default(nowIso),
  },
  (t) => [index('request_replays_source_idx').on(t.sourceTrafficRequestId)],
);

export const webhookEndpoints = sqliteTable('webhook_endpoints', {
  id: text('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  description: text('description'),
  projectId: text('project_id').references(() => projects.id, { onDelete: 'set null' }),
  tunnelId: text('tunnel_id').references(() => cloudflareTunnels.id, { onDelete: 'set null' }),
  responseStatus: integer('response_status').notNull().default(200),
  responseHeadersJson: text('response_headers_json').notNull().default('{}'),
  responseBody: text('response_body').notNull().default('{"ok":true}'),
  responseDelayMs: integer('response_delay_ms').notNull().default(0),
  encryptedSigningSecret: text('encrypted_signing_secret'),
  signatureProvider: text('signature_provider'), // none | hmac-sha256 | stripe | github
  signatureHeader: text('signature_header'),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
  expiresAt: text('expires_at'),
  createdAt: text('created_at').notNull().default(nowIso),
  updatedAt: text('updated_at').notNull().default(nowIso),
});

export const webhookForwardingRules = sqliteTable(
  'webhook_forwarding_rules',
  {
    id: text('id').primaryKey(),
    endpointId: text('endpoint_id')
      .notNull()
      .references(() => webhookEndpoints.id, { onDelete: 'cascade' }),
    targetUrl: text('target_url').notNull(),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
    preserveHeaders: integer('preserve_headers', { mode: 'boolean' }).notNull().default(true),
    failOnForwardError: integer('fail_on_forward_error', { mode: 'boolean' })
      .notNull()
      .default(true),
    timeoutMs: integer('timeout_ms').notNull().default(10000),
    createdAt: text('created_at').notNull().default(nowIso),
  },
  (t) => [index('webhook_fwd_rules_endpoint_idx').on(t.endpointId)],
);

export const webhookEvents = sqliteTable(
  'webhook_events',
  {
    id: text('id').primaryKey(),
    endpointId: text('endpoint_id')
      .notNull()
      .references(() => webhookEndpoints.id, { onDelete: 'cascade' }),
    trafficRequestId: text('traffic_request_id').references(() => trafficRequests.id, {
      onDelete: 'set null',
    }),
    method: text('method').notNull(),
    sanitizedHeaders: text('sanitized_headers'),
    sanitizedQuery: text('sanitized_query'),
    sanitizedBody: text('sanitized_body'),
    contentType: text('content_type'),
    sizeBytes: integer('size_bytes').notNull().default(0),
    signatureValid: integer('signature_valid', { mode: 'boolean' }),
    forwardedStatus: text('forwarded_status'), // skipped | success | failed
    forwardedResponseCode: integer('forwarded_response_code'),
    forwardedError: text('forwarded_error'),
    sourceIp: text('source_ip'),
    receivedAt: text('received_at').notNull().default(nowIso),
  },
  (t) => [index('webhook_events_endpoint_received_idx').on(t.endpointId, t.receivedAt)],
);

export const endpointProtectionRules = sqliteTable(
  'endpoint_protection_rules',
  {
    id: text('id').primaryKey(),
    hostnameId: text('hostname_id').references(() => tunnelHostnames.id, { onDelete: 'cascade' }),
    publicHostname: text('public_hostname').notNull(),
    protectionType: text('protection_type').notNull(), // basic_auth | ip_allowlist | rate_limit | signed_link
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
    username: text('username'),
    passwordHash: text('password_hash'),
    ipAllowlistJson: text('ip_allowlist_json').notNull().default('[]'),
    rateLimitPerMinute: integer('rate_limit_per_minute'),
    expiresAt: text('expires_at'),
    createdAt: text('created_at').notNull().default(nowIso),
    updatedAt: text('updated_at').notNull().default(nowIso),
  },
  (t) => [index('endpoint_prot_hostname_idx').on(t.publicHostname)],
);

export const temporaryAccessLinks = sqliteTable(
  'temporary_access_links',
  {
    id: text('id').primaryKey(),
    publicHostname: text('public_hostname').notNull(),
    tokenHash: text('token_hash').notNull(),
    label: text('label'),
    maxUses: integer('max_uses'),
    usedCount: integer('used_count').notNull().default(0),
    expiresAt: text('expires_at').notNull(),
    revokedAt: text('revoked_at'),
    createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: text('created_at').notNull().default(nowIso),
  },
  (t) => [index('temp_access_links_host_idx').on(t.publicHostname)],
);

export const networkDiagnostics = sqliteTable(
  'network_diagnostics',
  {
    id: text('id').primaryKey(),
    checkType: text('check_type').notNull(), // internet | dns | port | http | https | tcp | tls | cloudflare_api | gateway | cloudflared | pm2 | clock | proxy
    target: text('target'),
    status: text('status').notNull(), // pass | warn | fail
    durationMs: integer('duration_ms'),
    summary: text('summary').notNull(),
    detailsJson: text('details_json').notNull().default('{}'),
    remediation: text('remediation'),
    runBy: text('run_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: text('created_at').notNull().default(nowIso),
  },
  (t) => [index('net_diag_created_idx').on(t.createdAt)],
);
