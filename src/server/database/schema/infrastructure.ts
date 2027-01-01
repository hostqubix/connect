import { sql } from 'drizzle-orm';
import {
  index,
  integer,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';
import { cloudflareAccounts, cloudflareConnections, cloudflareTunnels, tunnelHostnames } from './cloudflare';
import { projects, projectServices } from './projects';

const nowIso = sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`;

export const cloudflaredInstallations = sqliteTable('cloudflared_installations', {
  id: text('id').primaryKey(),
  platform: text('platform').notNull(),
  arch: text('arch').notNull(),
  executablePath: text('executable_path').notNull(),
  version: text('version'),
  installMethod: text('install_method').notNull().default('unknown'), // homebrew | winget | binary | deb | rpm | system | custom
  isManaged: integer('is_managed', { mode: 'boolean' }).notNull().default(false),
  isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
  verifiedAt: text('verified_at'),
  latestAvailableVersion: text('latest_available_version'),
  createdAt: text('created_at').notNull().default(nowIso),
  updatedAt: text('updated_at').notNull().default(nowIso),
});

export const cloudflaredServices = sqliteTable(
  'cloudflared_services',
  {
    id: text('id').primaryKey(),
    connectorKey: text('connector_key').notNull().unique(),
    tunnelId: text('tunnel_id')
      .notNull()
      .references(() => cloudflareTunnels.id, { onDelete: 'cascade' }),
    serviceManager: text('service_manager').notNull().default('child_process'), // child_process | launchd | systemd | windows_service | pm2
    tokenFilePath: text('token_file_path'),
    configFilePath: text('config_file_path'),
    pid: integer('pid'),
    status: text('status').notNull().default('stopped'), // stopped | starting | running | stopping | failed | crashed
    autoStart: integer('auto_start', { mode: 'boolean' }).notNull().default(false),
    restartPolicy: text('restart_policy').notNull().default('on-failure'),
    executablePath: text('executable_path'),
    version: text('version'),
    uptimeStartedAt: text('uptime_started_at'),
    lastError: text('last_error'),
    createdAt: text('created_at').notNull().default(nowIso),
    updatedAt: text('updated_at').notNull().default(nowIso),
  },
  (t) => [index('cloudflared_services_tunnel_idx').on(t.tunnelId)],
);

export const managedProcesses = sqliteTable(
  'managed_processes',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull().unique(),
    processType: text('process_type').notNull(), // web | worker | gateway | connector | project_service
    supervisor: text('supervisor').notNull().default('pm2'), // pm2 | native | child_process
    pid: integer('pid'),
    status: text('status').notNull().default('stopped'),
    cpuPercent: real('cpu_percent'),
    memoryBytes: integer('memory_bytes'),
    restartCount: integer('restart_count').notNull().default(0),
    autoStart: integer('auto_start', { mode: 'boolean' }).notNull().default(true),
    configJson: text('config_json').notNull().default('{}'),
    lastRestartAt: text('last_restart_at'),
    lastError: text('last_error'),
    startedAt: text('started_at'),
    updatedAt: text('updated_at').notNull().default(nowIso),
  },
);

export const processEvents = sqliteTable(
  'process_events',
  {
    id: text('id').primaryKey(),
    processId: text('process_id').references(() => managedProcesses.id, { onDelete: 'cascade' }),
    processName: text('process_name').notNull(),
    eventType: text('event_type').notNull(),
    message: text('message'),
    metadataJson: text('metadata_json').notNull().default('{}'),
    createdAt: text('created_at').notNull().default(nowIso),
  },
  (t) => [index('process_events_name_created_idx').on(t.processName, t.createdAt)],
);

export const processMetrics = sqliteTable(
  'process_metrics',
  {
    id: text('id').primaryKey(),
    processId: text('process_id').references(() => managedProcesses.id, { onDelete: 'cascade' }),
    cpuPercent: real('cpu_percent'),
    memoryBytes: integer('memory_bytes'),
    uptimeSeconds: integer('uptime_seconds'),
    recordedAt: text('recorded_at').notNull().default(nowIso),
  },
  (t) => [index('process_metrics_proc_idx').on(t.processId, t.recordedAt)],
);

export const processLogs = sqliteTable(
  'process_logs',
  {
    id: text('id').primaryKey(),
    processName: text('process_name').notNull(),
    stream: text('stream').notNull().default('stdout'),
    level: text('level').notNull().default('info'),
    message: text('message').notNull(),
    createdAt: text('created_at').notNull().default(nowIso),
  },
  (t) => [index('process_logs_name_created_idx').on(t.processName, t.createdAt)],
);

export const gatewayInstances = sqliteTable('gateway_instances', {
  id: text('id').primaryKey(),
  name: text('name').notNull().unique(),
  listenHost: text('listen_host').notNull().default('127.0.0.1'),
  listenPort: integer('listen_port').notNull().default(9080),
  status: text('status').notNull().default('stopped'), // running | stopped | degraded
  pid: integer('pid'),
  droppedLogCount: integer('dropped_log_count').notNull().default(0),
  activeConnections: integer('active_connections').notNull().default(0),
  lastHeartbeatAt: text('last_heartbeat_at'),
  startedAt: text('started_at'),
  updatedAt: text('updated_at').notNull().default(nowIso),
});

export const gatewayRoutes = sqliteTable(
  'gateway_routes',
  {
    id: text('id').primaryKey(),
    cloudflareAccountId: text('cloudflare_account_id').references(() => cloudflareAccounts.id, {
      onDelete: 'set null',
    }),
    tunnelId: text('tunnel_id').references(() => cloudflareTunnels.id, { onDelete: 'set null' }),
    hostnameId: text('hostname_id').references(() => tunnelHostnames.id, { onDelete: 'set null' }),
    projectId: text('project_id').references(() => projects.id, { onDelete: 'set null' }),
    projectServiceId: text('project_service_id').references(() => projectServices.id, {
      onDelete: 'set null',
    }),
    publicHostname: text('public_hostname').notNull(),
    pathPattern: text('path_pattern').notNull().default('/'),
    originUrl: text('origin_url').notNull(),
    originProtocol: text('origin_protocol').notNull().default('http'),
    originHost: text('origin_host').notNull(),
    originPort: integer('origin_port').notNull(),
    gatewayListener: text('gateway_listener').notNull().default('127.0.0.1:9080'),
    routePriority: integer('route_priority').notNull().default(100),
    preserveHostHeader: integer('preserve_host_header', { mode: 'boolean' })
      .notNull()
      .default(true),
    originHostHeader: text('origin_host_header'),
    verifyOriginTls: integer('verify_origin_tls', { mode: 'boolean' }).notNull().default(true),
    connectionTimeoutMs: integer('connection_timeout_ms').notNull().default(10000),
    requestTimeoutMs: integer('request_timeout_ms').notNull().default(60000),
    idleTimeoutMs: integer('idle_timeout_ms').notNull().default(120000),
    websocketEnabled: integer('websocket_enabled', { mode: 'boolean' }).notNull().default(true),
    streamingEnabled: integer('streaming_enabled', { mode: 'boolean' }).notNull().default(true),
    trafficLoggingEnabled: integer('traffic_logging_enabled', { mode: 'boolean' })
      .notNull()
      .default(true),
    capturePolicyId: text('capture_policy_id'),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
    configurationVersion: integer('configuration_version').notNull().default(1),
    lastDeployedAt: text('last_deployed_at'),
    createdAt: text('created_at').notNull().default(nowIso),
    updatedAt: text('updated_at').notNull().default(nowIso),
  },
  (t) => [
    index('gateway_routes_hostname_idx').on(t.publicHostname),
    index('gateway_routes_enabled_idx').on(t.enabled, t.routePriority),
  ],
);

export const gatewayConfigurationVersions = sqliteTable(
  'gateway_configuration_versions',
  {
    id: text('id').primaryKey(),
    gatewayInstanceId: text('gateway_instance_id').references(() => gatewayInstances.id, {
      onDelete: 'cascade',
    }),
    version: integer('version').notNull(),
    routesSnapshotJson: text('routes_snapshot_json').notNull(),
    changeSummary: text('change_summary'),
    createdAt: text('created_at').notNull().default(nowIso),
  },
);

export const gatewayEvents = sqliteTable(
  'gateway_events',
  {
    id: text('id').primaryKey(),
    gatewayInstanceId: text('gateway_instance_id').references(() => gatewayInstances.id, {
      onDelete: 'set null',
    }),
    eventType: text('event_type').notNull(),
    message: text('message').notNull(),
    metadataJson: text('metadata_json').notNull().default('{}'),
    createdAt: text('created_at').notNull().default(nowIso),
  },
  (t) => [index('gateway_events_created_idx').on(t.createdAt)],
);

export const gatewayMetrics = sqliteTable(
  'gateway_metrics',
  {
    id: text('id').primaryKey(),
    gatewayInstanceId: text('gateway_instance_id').references(() => gatewayInstances.id, {
      onDelete: 'cascade',
    }),
    requestsCount: integer('requests_count').notNull().default(0),
    errorCount: integer('error_count').notNull().default(0),
    droppedLogCount: integer('dropped_log_count').notNull().default(0),
    activeConnections: integer('active_connections').notNull().default(0),
    bytesIn: integer('bytes_in').notNull().default(0),
    bytesOut: integer('bytes_out').notNull().default(0),
    recordedAt: text('recorded_at').notNull().default(nowIso),
  },
  (t) => [index('gateway_metrics_recorded_idx').on(t.recordedAt)],
);

export const backgroundJobs = sqliteTable(
  'background_jobs',
  {
    id: text('id').primaryKey(),
    jobType: text('job_type').notNull(),
    correlationId: text('correlation_id'),
    resourceKey: text('resource_key'),
    payloadJson: text('payload_json').notNull().default('{}'),
    resultJson: text('result_json'),
    status: text('status').notNull().default('pending'), // pending | running | completed | failed | cancelled
    priority: integer('priority').notNull().default(100),
    progressPercent: integer('progress_percent').notNull().default(0),
    progressMessage: text('progress_message'),
    attempts: integer('attempts').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull().default(3),
    timeoutMs: integer('timeout_ms').notNull().default(120000),
    lockedBy: text('locked_by'),
    leaseExpiresAt: text('lease_expires_at'),
    runAfter: text('run_after').notNull().default(nowIso),
    startedAt: text('started_at'),
    completedAt: text('completed_at'),
    errorMessage: text('error_message'),
    createdAt: text('created_at').notNull().default(nowIso),
    updatedAt: text('updated_at').notNull().default(nowIso),
  },
  (t) => [
    index('bg_jobs_status_run_after_idx').on(t.status, t.runAfter, t.priority),
    index('bg_jobs_resource_key_idx').on(t.resourceKey, t.status),
  ],
);

export const jobAttempts = sqliteTable(
  'job_attempts',
  {
    id: text('id').primaryKey(),
    jobId: text('job_id')
      .notNull()
      .references(() => backgroundJobs.id, { onDelete: 'cascade' }),
    attemptNumber: integer('attempt_number').notNull(),
    status: text('status').notNull(),
    workerId: text('worker_id'),
    errorMessage: text('error_message'),
    startedAt: text('started_at').notNull(),
    completedAt: text('completed_at'),
  },
  (t) => [index('job_attempts_job_idx').on(t.jobId)],
);

export const jobLogs = sqliteTable(
  'job_logs',
  {
    id: text('id').primaryKey(),
    jobId: text('job_id')
      .notNull()
      .references(() => backgroundJobs.id, { onDelete: 'cascade' }),
    level: text('level').notNull().default('info'),
    message: text('message').notNull(),
    metadataJson: text('metadata_json'),
    createdAt: text('created_at').notNull().default(nowIso),
  },
  (t) => [index('job_logs_job_idx').on(t.jobId, t.createdAt)],
);

export const synchronizationRuns = sqliteTable(
  'synchronization_runs',
  {
    id: text('id').primaryKey(),
    connectionId: text('connection_id')
      .notNull()
      .references(() => cloudflareConnections.id, { onDelete: 'cascade' }),
    accountId: text('account_id').references(() => cloudflareAccounts.id, { onDelete: 'set null' }),
    scope: text('scope').notNull().default('full'), // full | accounts | zones | tunnels | dns | routes | access
    trigger: text('trigger').notNull().default('manual'), // initial | scheduled | manual | post_mutation
    correlationId: text('correlation_id'),
    status: text('status').notNull().default('running'), // running | completed | partial | failed | cancelled
    itemsDiscovered: integer('items_discovered').notNull().default(0),
    itemsUpdated: integer('items_updated').notNull().default(0),
    itemsDeleted: integer('items_deleted').notNull().default(0),
    itemsFailed: integer('items_failed').notNull().default(0),
    errorSummary: text('error_summary'),
    startedAt: text('started_at').notNull().default(nowIso),
    completedAt: text('completed_at'),
  },
  (t) => [index('sync_runs_conn_started_idx').on(t.connectionId, t.startedAt)],
);

export const synchronizationItems = sqliteTable(
  'synchronization_items',
  {
    id: text('id').primaryKey(),
    runId: text('run_id')
      .notNull()
      .references(() => synchronizationRuns.id, { onDelete: 'cascade' }),
    resourceType: text('resource_type').notNull(),
    resourceId: text('resource_id'),
    action: text('action').notNull(), // discovered | updated | unchanged | deleted_remote | permission_denied | failed
    message: text('message'),
    createdAt: text('created_at').notNull().default(nowIso),
  },
  (t) => [index('sync_items_run_idx').on(t.runId)],
);

export const synchronizationStates = sqliteTable(
  'synchronization_states',
  {
    id: text('id').primaryKey(),
    connectionId: text('connection_id')
      .notNull()
      .references(() => cloudflareConnections.id, { onDelete: 'cascade' }),
    resourceType: text('resource_type').notNull(),
    intervalSeconds: integer('interval_seconds').notNull().default(300),
    lastSyncedAt: text('last_synced_at'),
    nextSyncAt: text('next_sync_at'),
    lastStatus: text('last_status'),
    consecutiveFailures: integer('consecutive_failures').notNull().default(0),
    cursor: text('cursor'),
    updatedAt: text('updated_at').notNull().default(nowIso),
  },
  (t) => [uniqueIndex('sync_states_conn_res_idx').on(t.connectionId, t.resourceType)],
);
