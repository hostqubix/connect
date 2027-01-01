import { sql } from 'drizzle-orm';
import {
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';
import { users } from './auth';

const nowIso = sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`;

export const cloudflareOauthClients = sqliteTable('cloudflare_oauth_clients', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  clientId: text('client_id').notNull(),
  encryptedClientSecret: text('encrypted_client_secret'),
  clientType: text('client_type').notNull().default('public'), // public | confidential
  redirectUri: text('redirect_uri').notNull(),
  authorizationUrl: text('authorization_url').notNull(),
  tokenUrl: text('token_url').notNull(),
  scopesJson: text('scopes_json').notNull().default('[]'),
  isDefault: integer('is_default', { mode: 'boolean' }).notNull().default(false),
  createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: text('created_at').notNull().default(nowIso),
  updatedAt: text('updated_at').notNull().default(nowIso),
});

export const cloudflareConnections = sqliteTable(
  'cloudflare_connections',
  {
    id: text('id').primaryKey(),
    label: text('label').notNull(),
    authMethod: text('auth_method').notNull(), // oauth | api_token
    oauthClientId: text('oauth_client_id').references(() => cloudflareOauthClients.id, {
      onDelete: 'set null',
    }),
    encryptedAccessToken: text('encrypted_access_token'),
    encryptedRefreshToken: text('encrypted_refresh_token'),
    encryptedApiToken: text('encrypted_api_token'),
    tokenExpiresAt: text('token_expires_at'),
    grantedScopesJson: text('granted_scopes_json').notNull().default('[]'),
    detectedCapabilitiesJson: text('detected_capabilities_json').notNull().default('{}'),
    status: text('status').notNull().default('active'), // active | expired | revoked | error | permission_limited
    lastValidatedAt: text('last_validated_at'),
    lastSyncAt: text('last_sync_at'),
    lastError: text('last_error'),
    createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: text('created_at').notNull().default(nowIso),
    updatedAt: text('updated_at').notNull().default(nowIso),
  },
  (t) => [index('cf_connections_status_idx').on(t.status)],
);

export const cloudflareAccounts = sqliteTable(
  'cloudflare_accounts',
  {
    id: text('id').primaryKey(), // local UUID
    connectionId: text('connection_id')
      .notNull()
      .references(() => cloudflareConnections.id, { onDelete: 'cascade' }),
    remoteAccountId: text('remote_account_id').notNull(),
    name: text('name').notNull(),
    type: text('type'),
    capabilitiesJson: text('capabilities_json').notNull().default('{}'),
    syncStatus: text('sync_status').notNull().default('synced'), // synced | stale | permission_denied | error | deleted_remote
    lastSyncedAt: text('last_synced_at'),
    createdAt: text('created_at').notNull().default(nowIso),
    updatedAt: text('updated_at').notNull().default(nowIso),
  },
  (t) => [
    uniqueIndex('cf_accounts_conn_remote_idx').on(t.connectionId, t.remoteAccountId),
    index('cf_accounts_remote_id_idx').on(t.remoteAccountId),
  ],
);

export const cloudflareZones = sqliteTable(
  'cloudflare_zones',
  {
    id: text('id').primaryKey(),
    connectionId: text('connection_id')
      .notNull()
      .references(() => cloudflareConnections.id, { onDelete: 'cascade' }),
    accountId: text('account_id').references(() => cloudflareAccounts.id, { onDelete: 'cascade' }),
    remoteZoneId: text('remote_zone_id').notNull(),
    name: text('name').notNull(),
    status: text('status').notNull().default('active'),
    paused: integer('paused', { mode: 'boolean' }).notNull().default(false),
    type: text('type'),
    planName: text('plan_name'),
    nameServersJson: text('name_servers_json').notNull().default('[]'),
    syncStatus: text('sync_status').notNull().default('synced'),
    lastSyncedAt: text('last_synced_at'),
    createdAt: text('created_at').notNull().default(nowIso),
    updatedAt: text('updated_at').notNull().default(nowIso),
  },
  (t) => [
    uniqueIndex('cf_zones_conn_remote_idx').on(t.connectionId, t.remoteZoneId),
    index('cf_zones_account_idx').on(t.accountId),
    index('cf_zones_name_idx').on(t.name),
  ],
);

export const cloudflareTunnels = sqliteTable(
  'cloudflare_tunnels',
  {
    id: text('id').primaryKey(),
    connectionId: text('connection_id')
      .notNull()
      .references(() => cloudflareConnections.id, { onDelete: 'cascade' }),
    accountId: text('account_id')
      .notNull()
      .references(() => cloudflareAccounts.id, { onDelete: 'cascade' }),
    remoteTunnelId: text('remote_tunnel_id').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    tagsJson: text('tags_json').notNull().default('[]'),
    tunnelType: text('tunnel_type').notNull().default('cfd_tunnel'),
    configSrc: text('config_src').notNull().default('cloudflare'), // cloudflare | local
    status: text('status').notNull().default('inactive'), // healthy | degraded | inactive | down
    connsActiveAt: text('conns_active_at'),
    connsInactiveAt: text('conns_inactive_at'),
    remoteCreatedAt: text('remote_created_at'),
    remoteDeletedAt: text('remote_deleted_at'),
    metadataJson: text('metadata_json').notNull().default('{}'),
    syncStatus: text('sync_status').notNull().default('synced'),
    lastSyncedAt: text('last_synced_at'),
    createdAt: text('created_at').notNull().default(nowIso),
    updatedAt: text('updated_at').notNull().default(nowIso),
  },
  (t) => [
    uniqueIndex('cf_tunnels_account_remote_idx').on(t.accountId, t.remoteTunnelId),
    index('cf_tunnels_status_idx').on(t.status),
  ],
);

export const tunnelConfigurations = sqliteTable(
  'tunnel_configurations',
  {
    id: text('id').primaryKey(),
    tunnelId: text('tunnel_id')
      .notNull()
      .unique()
      .references(() => cloudflareTunnels.id, { onDelete: 'cascade' }),
    version: integer('version').notNull().default(1),
    configJson: text('config_json').notNull(),
    warpRoutingEnabled: integer('warp_routing_enabled', { mode: 'boolean' })
      .notNull()
      .default(false),
    source: text('source').notNull().default('cloudflare'),
    lastSyncedAt: text('last_synced_at'),
    updatedAt: text('updated_at').notNull().default(nowIso),
  },
);

export const tunnelConfigurationVersions = sqliteTable(
  'tunnel_configuration_versions',
  {
    id: text('id').primaryKey(),
    tunnelId: text('tunnel_id')
      .notNull()
      .references(() => cloudflareTunnels.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    configJson: text('config_json').notNull(),
    changeSummary: text('change_summary'),
    source: text('source').notNull().default('local'), // local | remote_sync | rollback | gateway_toggle
    createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: text('created_at').notNull().default(nowIso),
  },
  (t) => [index('tunnel_config_versions_tunnel_idx').on(t.tunnelId, t.version)],
);

export const tunnelHostnames = sqliteTable(
  'tunnel_hostnames',
  {
    id: text('id').primaryKey(),
    tunnelId: text('tunnel_id')
      .notNull()
      .references(() => cloudflareTunnels.id, { onDelete: 'cascade' }),
    zoneId: text('zone_id').references(() => cloudflareZones.id, { onDelete: 'set null' }),
    hostname: text('hostname').notNull(),
    pathPattern: text('path_pattern'),
    serviceUrl: text('service_url').notNull(),
    originRequestJson: text('origin_request_json').notNull().default('{}'),
    ruleOrder: integer('rule_order').notNull().default(0),
    gatewayEnabled: integer('gateway_enabled', { mode: 'boolean' }).notNull().default(false),
    originalServiceUrl: text('original_service_url'),
    managedDnsRecordId: text('managed_dns_record_id'),
    createdAt: text('created_at').notNull().default(nowIso),
    updatedAt: text('updated_at').notNull().default(nowIso),
  },
  (t) => [
    index('tunnel_hostnames_tunnel_idx').on(t.tunnelId),
    index('tunnel_hostnames_hostname_idx').on(t.hostname),
  ],
);

export const cloudflareVirtualNetworks = sqliteTable(
  'cloudflare_virtual_networks',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id')
      .notNull()
      .references(() => cloudflareAccounts.id, { onDelete: 'cascade' }),
    remoteVnetId: text('remote_vnet_id').notNull(),
    name: text('name').notNull(),
    comment: text('comment'),
    isDefault: integer('is_default', { mode: 'boolean' }).notNull().default(false),
    syncStatus: text('sync_status').notNull().default('synced'),
    lastSyncedAt: text('last_synced_at'),
    createdAt: text('created_at').notNull().default(nowIso),
    updatedAt: text('updated_at').notNull().default(nowIso),
  },
  (t) => [uniqueIndex('cf_vnets_account_remote_idx').on(t.accountId, t.remoteVnetId)],
);

export const tunnelRoutes = sqliteTable(
  'tunnel_routes',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id')
      .notNull()
      .references(() => cloudflareAccounts.id, { onDelete: 'cascade' }),
    tunnelId: text('tunnel_id').references(() => cloudflareTunnels.id, { onDelete: 'cascade' }),
    virtualNetworkId: text('virtual_network_id').references(() => cloudflareVirtualNetworks.id, {
      onDelete: 'set null',
    }),
    remoteRouteId: text('remote_route_id'),
    networkCidr: text('network_cidr').notNull(),
    comment: text('comment'),
    syncStatus: text('sync_status').notNull().default('synced'),
    lastSyncedAt: text('last_synced_at'),
    createdAt: text('created_at').notNull().default(nowIso),
    updatedAt: text('updated_at').notNull().default(nowIso),
  },
  (t) => [
    index('tunnel_routes_tunnel_idx').on(t.tunnelId),
    index('tunnel_routes_account_idx').on(t.accountId),
  ],
);

export const tunnelConnectors = sqliteTable(
  'tunnel_connectors',
  {
    id: text('id').primaryKey(),
    tunnelId: text('tunnel_id')
      .notNull()
      .references(() => cloudflareTunnels.id, { onDelete: 'cascade' }),
    remoteConnectorId: text('remote_connector_id').notNull(),
    clientVersion: text('client_version'),
    arch: text('arch'),
    openedAt: text('opened_at'),
    status: text('status').notNull().default('connected'), // connected | disconnected
    connectionsJson: text('connections_json').notNull().default('[]'),
    isLocalManaged: integer('is_local_managed', { mode: 'boolean' }).notNull().default(false),
    lastSyncedAt: text('last_synced_at'),
    createdAt: text('created_at').notNull().default(nowIso),
    updatedAt: text('updated_at').notNull().default(nowIso),
  },
  (t) => [
    uniqueIndex('tunnel_connectors_tunnel_remote_idx').on(t.tunnelId, t.remoteConnectorId),
  ],
);

export const tunnelTokens = sqliteTable('tunnel_tokens', {
  id: text('id').primaryKey(),
  tunnelId: text('tunnel_id')
    .notNull()
    .unique()
    .references(() => cloudflareTunnels.id, { onDelete: 'cascade' }),
  encryptedToken: text('encrypted_token').notNull(),
  keyId: text('key_id').notNull(),
  rotatedAt: text('rotated_at'),
  createdAt: text('created_at').notNull().default(nowIso),
  updatedAt: text('updated_at').notNull().default(nowIso),
});

export const dnsRecords = sqliteTable(
  'dns_records',
  {
    id: text('id').primaryKey(),
    zoneId: text('zone_id')
      .notNull()
      .references(() => cloudflareZones.id, { onDelete: 'cascade' }),
    remoteRecordId: text('remote_record_id').notNull(),
    type: text('type').notNull(),
    name: text('name').notNull(),
    content: text('content').notNull(),
    ttl: integer('ttl').notNull().default(1),
    proxied: integer('proxied', { mode: 'boolean' }).notNull().default(false),
    priority: integer('priority'),
    comment: text('comment'),
    managedByHostqubix: integer('managed_by_hostqubix', { mode: 'boolean' })
      .notNull()
      .default(false),
    associatedTunnelId: text('associated_tunnel_id').references(() => cloudflareTunnels.id, {
      onDelete: 'set null',
    }),
    syncStatus: text('sync_status').notNull().default('synced'),
    lastSyncedAt: text('last_synced_at'),
    createdAt: text('created_at').notNull().default(nowIso),
    updatedAt: text('updated_at').notNull().default(nowIso),
  },
  (t) => [
    uniqueIndex('dns_records_zone_remote_idx').on(t.zoneId, t.remoteRecordId),
    index('dns_records_name_type_idx').on(t.name, t.type),
  ],
);

export const accessApplications = sqliteTable(
  'access_applications',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id')
      .notNull()
      .references(() => cloudflareAccounts.id, { onDelete: 'cascade' }),
    remoteAppId: text('remote_app_id').notNull(),
    name: text('name').notNull(),
    domain: text('domain').notNull(),
    type: text('type').notNull().default('self_hosted'),
    sessionDuration: text('session_duration'),
    allowedIdpsJson: text('allowed_idps_json').notNull().default('[]'),
    metadataJson: text('metadata_json').notNull().default('{}'),
    syncStatus: text('sync_status').notNull().default('synced'),
    lastSyncedAt: text('last_synced_at'),
    createdAt: text('created_at').notNull().default(nowIso),
    updatedAt: text('updated_at').notNull().default(nowIso),
  },
  (t) => [uniqueIndex('access_apps_account_remote_idx').on(t.accountId, t.remoteAppId)],
);

export const accessPolicies = sqliteTable(
  'access_policies',
  {
    id: text('id').primaryKey(),
    applicationId: text('application_id')
      .notNull()
      .references(() => accessApplications.id, { onDelete: 'cascade' }),
    remotePolicyId: text('remote_policy_id').notNull(),
    name: text('name').notNull(),
    decision: text('decision').notNull(), // allow | deny | non_identity | bypass
    precedence: integer('precedence').notNull().default(1),
    includeJson: text('include_json').notNull().default('[]'),
    excludeJson: text('exclude_json').notNull().default('[]'),
    requireJson: text('require_json').notNull().default('[]'),
    lastSyncedAt: text('last_synced_at'),
    createdAt: text('created_at').notNull().default(nowIso),
    updatedAt: text('updated_at').notNull().default(nowIso),
  },
  (t) => [uniqueIndex('access_policies_app_remote_idx').on(t.applicationId, t.remotePolicyId)],
);
