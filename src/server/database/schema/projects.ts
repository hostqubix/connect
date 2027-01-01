import { sql } from 'drizzle-orm';
import {
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';
import { cloudflareTunnels } from './cloudflare';

const nowIso = sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`;

export const projects = sqliteTable(
  'projects',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    description: text('description'),
    directoryPath: text('directory_path').notNull(),
    framework: text('framework').notNull().default('custom'),
    packageManager: text('package_manager'),
    defaultPort: integer('default_port'),
    detectedMetadataJson: text('detected_metadata_json').notNull().default('{}'),
    autoStart: integer('auto_start', { mode: 'boolean' }).notNull().default(false),
    tagsJson: text('tags_json').notNull().default('[]'),
    createdAt: text('created_at').notNull().default(nowIso),
    updatedAt: text('updated_at').notNull().default(nowIso),
  },
  (t) => [
    uniqueIndex('projects_slug_idx').on(t.slug),
    uniqueIndex('projects_dir_idx').on(t.directoryPath),
  ],
);

export const projectServices = sqliteTable(
  'project_services',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    serviceType: text('service_type').notNull().default('web'), // web | api | worker | scheduler | websocket | vite | custom
    command: text('command').notNull(),
    argsJson: text('args_json').notNull().default('[]'),
    workingDirectory: text('working_directory'),
    protocol: text('protocol').notNull().default('http'),
    host: text('host').notNull().default('127.0.0.1'),
    port: integer('port'),
    startupOrder: integer('startup_order').notNull().default(0),
    dependsOnServiceId: text('depends_on_service_id'),
    autoRestart: integer('auto_restart', { mode: 'boolean' }).notNull().default(false),
    autoStart: integer('auto_start', { mode: 'boolean' }).notNull().default(false),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
    createdAt: text('created_at').notNull().default(nowIso),
    updatedAt: text('updated_at').notNull().default(nowIso),
  },
  (t) => [index('project_services_project_idx').on(t.projectId)],
);

export const projectEnvironmentVariables = sqliteTable(
  'project_environment_variables',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    serviceId: text('service_id').references(() => projectServices.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    valueEncrypted: text('value_encrypted'),
    valuePlain: text('value_plain'),
    isSecret: integer('is_secret', { mode: 'boolean' }).notNull().default(false),
    createdAt: text('created_at').notNull().default(nowIso),
    updatedAt: text('updated_at').notNull().default(nowIso),
  },
  (t) => [index('project_env_project_idx').on(t.projectId)],
);

export const projectProcesses = sqliteTable(
  'project_processes',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    serviceId: text('service_id')
      .notNull()
      .references(() => projectServices.id, { onDelete: 'cascade' }),
    pid: integer('pid'),
    status: text('status').notNull().default('stopped'), // stopped | starting | running | stopping | failed | crashed
    exitCode: integer('exit_code'),
    restartCount: integer('restart_count').notNull().default(0),
    startedAt: text('started_at'),
    stoppedAt: text('stopped_at'),
    lastError: text('last_error'),
    cpuPercent: integer('cpu_percent'),
    memoryBytes: integer('memory_bytes'),
    updatedAt: text('updated_at').notNull().default(nowIso),
  },
  (t) => [
    uniqueIndex('project_processes_service_idx').on(t.serviceId),
    index('project_processes_status_idx').on(t.status),
  ],
);

export const projectProcessEvents = sqliteTable(
  'project_process_events',
  {
    id: text('id').primaryKey(),
    projectProcessId: text('project_process_id')
      .notNull()
      .references(() => projectProcesses.id, { onDelete: 'cascade' }),
    eventType: text('event_type').notNull(), // start | stop | restart | exit | crash | error
    message: text('message'),
    metadataJson: text('metadata_json').notNull().default('{}'),
    createdAt: text('created_at').notNull().default(nowIso),
  },
  (t) => [index('project_process_events_proc_idx').on(t.projectProcessId, t.createdAt)],
);

export const projectProcessLogs = sqliteTable(
  'project_process_logs',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    serviceId: text('service_id')
      .notNull()
      .references(() => projectServices.id, { onDelete: 'cascade' }),
    stream: text('stream').notNull().default('stdout'), // stdout | stderr | system
    message: text('message').notNull(),
    createdAt: text('created_at').notNull().default(nowIso),
  },
  (t) => [index('project_process_logs_service_idx').on(t.serviceId, t.createdAt)],
);

export const projectTunnels = sqliteTable(
  'project_tunnels',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    serviceId: text('service_id').references(() => projectServices.id, { onDelete: 'set null' }),
    tunnelId: text('tunnel_id')
      .notNull()
      .references(() => cloudflareTunnels.id, { onDelete: 'cascade' }),
    publicHostname: text('public_hostname'),
    createdAt: text('created_at').notNull().default(nowIso),
  },
  (t) => [
    uniqueIndex('project_tunnels_proj_tunnel_idx').on(t.projectId, t.tunnelId, t.publicHostname),
  ],
);

export const discoveredLocalServices = sqliteTable(
  'discovered_local_services',
  {
    id: text('id').primaryKey(),
    port: integer('port').notNull(),
    protocol: text('protocol').notNull().default('tcp'),
    listenAddress: text('listen_address').notNull(),
    pid: integer('pid'),
    processName: text('process_name'),
    executablePath: text('executable_path'),
    workingDirectory: text('working_directory'),
    detectedServiceType: text('detected_service_type'),
    httpAvailable: integer('http_available', { mode: 'boolean' }).notNull().default(false),
    httpsAvailable: integer('https_available', { mode: 'boolean' }).notNull().default(false),
    lastSeenAt: text('last_seen_at').notNull().default(nowIso),
  },
  (t) => [uniqueIndex('discovered_local_addr_port_idx').on(t.listenAddress, t.port, t.protocol)],
);

export const quickTunnels = sqliteTable(
  'quick_tunnels',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    projectId: text('project_id').references(() => projects.id, { onDelete: 'set null' }),
    serviceId: text('service_id').references(() => projectServices.id, { onDelete: 'set null' }),
    targetUrl: text('target_url').notNull(),
    publicUrl: text('public_url'),
    useGateway: integer('use_gateway', { mode: 'boolean' }).notNull().default(false),
    pid: integer('pid'),
    status: text('status').notNull().default('stopped'), // starting | running | stopped | failed
    expiresAt: text('expires_at'),
    lastError: text('last_error'),
    logsTail: text('logs_tail'),
    startedAt: text('started_at'),
    stoppedAt: text('stopped_at'),
    createdAt: text('created_at').notNull().default(nowIso),
    updatedAt: text('updated_at').notNull().default(nowIso),
  },
  (t) => [index('quick_tunnels_status_idx').on(t.status)],
);
