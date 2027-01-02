import { sql } from 'drizzle-orm';
import {
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';
import { projects } from './projects';

const nowIso = sql`(strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))`;

export const mailDomains = sqliteTable(
  'mail_domains',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull().unique(),
    projectId: text('project_id').references(() => projects.id, { onDelete: 'set null' }),
    status: text('status').notNull().default('active'), // active | disabled
    isDefault: integer('is_default', { mode: 'boolean' }).notNull().default(false),
    unknownRecipientPolicy: text('unknown_recipient_policy').notNull().default('capture_all'), // capture_all | catch_all | strict
    catchAllMailboxId: text('catch_all_mailbox_id'),
    description: text('description'),
    createdAt: text('created_at').notNull().default(nowIso),
    updatedAt: text('updated_at').notNull().default(nowIso),
  },
  (t) => [
    index('mail_domains_project_idx').on(t.projectId),
    index('mail_domains_status_idx').on(t.status),
  ],
);

export const mailMailboxes = sqliteTable(
  'mail_mailboxes',
  {
    id: text('id').primaryKey(),
    domainId: text('domain_id')
      .notNull()
      .references(() => mailDomains.id, { onDelete: 'restrict' }),
    projectId: text('project_id').references(() => projects.id, { onDelete: 'set null' }),
    username: text('username').notNull(),
    address: text('address').notNull().unique(),
    displayName: text('display_name').notNull(),
    description: text('description'),
    status: text('status').notNull().default('active'), // active | disabled
    isSystem: integer('is_system', { mode: 'boolean' }).notNull().default(false),
    retentionDays: integer('retention_days').notNull().default(30),
    maxMessages: integer('max_messages').notNull().default(500),
    storageQuotaMb: integer('storage_quota_mb').notNull().default(256),
    authUsername: text('auth_username'),
    authPasswordEncrypted: text('auth_password_encrypted'),
    lastReceivedAt: text('last_received_at'),
    createdAt: text('created_at').notNull().default(nowIso),
    updatedAt: text('updated_at').notNull().default(nowIso),
  },
  (t) => [
    index('mail_mailboxes_domain_idx').on(t.domainId),
    index('mail_mailboxes_project_idx').on(t.projectId),
    index('mail_mailboxes_status_idx').on(t.status),
  ],
);

export const mailAliases = sqliteTable(
  'mail_aliases',
  {
    id: text('id').primaryKey(),
    domainId: text('domain_id')
      .notNull()
      .references(() => mailDomains.id, { onDelete: 'cascade' }),
    address: text('address').notNull().unique(),
    targetMailboxId: text('target_mailbox_id')
      .notNull()
      .references(() => mailMailboxes.id, { onDelete: 'cascade' }),
    status: text('status').notNull().default('active'), // active | disabled
    description: text('description'),
    createdAt: text('created_at').notNull().default(nowIso),
    updatedAt: text('updated_at').notNull().default(nowIso),
  },
  (t) => [
    index('mail_aliases_domain_idx').on(t.domainId),
    index('mail_aliases_target_idx').on(t.targetMailboxId),
  ],
);

export const mailMessages = sqliteTable(
  'mail_messages',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id').references(() => projects.id, { onDelete: 'set null' }),
    smtpEnvelopeFrom: text('smtp_envelope_from').notNull().default(''),
    smtpEnvelopeToJson: text('smtp_envelope_to_json').notNull().default('[]'),
    fromHeader: text('from_header').notNull().default(''),
    fromAddress: text('from_address').notNull().default(''),
    fromName: text('from_name').notNull().default(''),
    toHeader: text('to_header').notNull().default(''),
    toAddressesJson: text('to_addresses_json').notNull().default('[]'),
    ccHeader: text('cc_header').notNull().default(''),
    bccHeader: text('bcc_header').notNull().default(''),
    replyToHeader: text('reply_to_header').notNull().default(''),
    subject: text('subject').notNull().default(''),
    snippet: text('snippet').notNull().default(''),
    messageIdHeader: text('message_id_header'),
    dateHeader: text('date_header'),
    receivedAt: text('received_at').notNull().default(nowIso),
    htmlBody: text('html_body'),
    textBody: text('text_body'),
    headersJson: text('headers_json').notNull().default('{}'),
    rawStoragePath: text('raw_storage_path'),
    mimeStructureJson: text('mime_structure_json').notNull().default('[]'),
    sizeBytes: integer('size_bytes').notNull().default(0),
    isRead: integer('is_read', { mode: 'boolean' }).notNull().default(false),
    isStarred: integer('is_starred', { mode: 'boolean' }).notNull().default(false),
    tagsJson: text('tags_json').notNull().default('[]'),
    attachmentCount: integer('attachment_count').notNull().default(0),
    hasRemoteImages: integer('has_remote_images', { mode: 'boolean' }).notNull().default(false),
    analysisJson: text('analysis_json').notNull().default('{}'),
    sessionMetaJson: text('session_meta_json').notNull().default('{}'),
    createdAt: text('created_at').notNull().default(nowIso),
    updatedAt: text('updated_at').notNull().default(nowIso),
  },
  (t) => [
    index('mail_messages_received_idx').on(t.receivedAt, t.id),
    index('mail_messages_read_idx').on(t.isRead),
    index('mail_messages_starred_idx').on(t.isStarred),
    index('mail_messages_project_idx').on(t.projectId),
    index('mail_messages_from_addr_idx').on(t.fromAddress),
    index('mail_messages_subject_idx').on(t.subject),
  ],
);

export const mailDeliveries = sqliteTable(
  'mail_deliveries',
  {
    id: text('id').primaryKey(),
    messageId: text('message_id')
      .notNull()
      .references(() => mailMessages.id, { onDelete: 'cascade' }),
    mailboxId: text('mailbox_id')
      .notNull()
      .references(() => mailMailboxes.id, { onDelete: 'cascade' }),
    originalRecipient: text('original_recipient').notNull(),
    resolvedRecipient: text('resolved_recipient').notNull(),
    aliasId: text('alias_id').references(() => mailAliases.id, { onDelete: 'set null' }),
    routingReason: text('routing_reason').notNull().default('mailbox'), // mailbox | alias | catch_all | capture_all | legacy
    isRead: integer('is_read', { mode: 'boolean' }).notNull().default(false),
    isStarred: integer('is_starred', { mode: 'boolean' }).notNull().default(false),
    isArchived: integer('is_archived', { mode: 'boolean' }).notNull().default(false),
    isTrashed: integer('is_trashed', { mode: 'boolean' }).notNull().default(false),
    tagsJson: text('tags_json').notNull().default('[]'),
    deliveredAt: text('delivered_at').notNull().default(nowIso),
    deletedAt: text('deleted_at'),
    updatedAt: text('updated_at').notNull().default(nowIso),
  },
  (t) => [
    uniqueIndex('mail_deliveries_msg_mailbox_uq').on(t.messageId, t.mailboxId),
    index('mail_deliveries_mailbox_delivered_idx').on(t.mailboxId, t.deliveredAt, t.id),
    index('mail_deliveries_state_idx').on(t.mailboxId, t.isTrashed, t.isArchived, t.isRead),
    index('mail_deliveries_starred_idx').on(t.mailboxId, t.isStarred),
    index('mail_deliveries_message_idx').on(t.messageId),
  ],
);

export const mailAttachments = sqliteTable(
  'mail_attachments',
  {
    id: text('id').primaryKey(),
    messageId: text('message_id')
      .notNull()
      .references(() => mailMessages.id, { onDelete: 'cascade' }),
    filename: text('filename').notNull(),
    contentType: text('content_type').notNull().default('application/octet-stream'),
    contentId: text('content_id'),
    contentDisposition: text('content_disposition').notNull().default('attachment'),
    sizeBytes: integer('size_bytes').notNull().default(0),
    storagePath: text('storage_path').notNull(),
    sha256: text('sha256').notNull(),
    isInline: integer('is_inline', { mode: 'boolean' }).notNull().default(false),
    createdAt: text('created_at').notNull().default(nowIso),
  },
  (t) => [
    index('mail_attachments_message_idx').on(t.messageId),
    index('mail_attachments_cid_idx').on(t.messageId, t.contentId),
  ],
);

export const mailSettings = sqliteTable('mail_settings', {
  id: text('id').primaryKey(), // 'global' or project:<projectId>
  projectId: text('project_id').references(() => projects.id, { onDelete: 'cascade' }),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
  host: text('host').notNull().default('127.0.0.1'),
  port: integer('port').notNull().default(1025),
  hostname: text('hostname').notNull().default('connect-mail.local'),
  allowRemote: integer('allow_remote', { mode: 'boolean' }).notNull().default(false),
  maxSizeMb: integer('max_size_mb').notNull().default(25),
  maxRecipients: integer('max_recipients').notNull().default(100),
  maxConnections: integer('max_connections').notNull().default(50),
  maxMessages: integer('max_messages').notNull().default(500),
  maxStorageMb: integer('max_storage_mb').notNull().default(1024),
  retentionDays: integer('retention_days').notNull().default(30),
  trashRetentionDays: integer('trash_retention_days').notNull().default(7),
  unknownRecipientPolicy: text('unknown_recipient_policy').notNull().default('capture_all'), // capture_all | catch_all | strict
  autoCreateMailbox: integer('auto_create_mailbox', { mode: 'boolean' }).notNull().default(false),
  defaultDomainId: text('default_domain_id'),
  ipAllowlistJson: text('ip_allowlist_json').notNull().default('[]'),
  rateLimitPerMinute: integer('rate_limit_per_minute').notNull().default(120),
  tlsMode: text('tls_mode').notNull().default('off'), // off | starttls | implicit
  tlsCertPath: text('tls_cert_path'),
  tlsKeyPath: text('tls_key_path'),
  authMode: text('auth_mode').notNull().default('none'), // none | accept_any | required
  authUsername: text('auth_username'),
  authPasswordEncrypted: text('auth_password_encrypted'),
  chaosJson: text('chaos_json').notNull().default('{}'),
  routingRulesJson: text('routing_rules_json').notNull().default('[]'),
  relayEnabled: integer('relay_enabled', { mode: 'boolean' }).notNull().default(false),
  relayHost: text('relay_host'),
  relayPort: integer('relay_port').default(587),
  relaySecure: integer('relay_secure', { mode: 'boolean' }).notNull().default(false),
  relayUsername: text('relay_username'),
  relayPasswordEncrypted: text('relay_password_encrypted'),
  relayAllowlistJson: text('relay_allowlist_json').notNull().default('[]'),
  updatedAt: text('updated_at').notNull().default(nowIso),
});

export const mailEvents = sqliteTable(
  'mail_events',
  {
    id: text('id').primaryKey(),
    eventType: text('event_type').notNull(), // received | deleted | cleared | error | relay | config | chaos | routing | mailbox | domain | alias
    severity: text('severity').notNull().default('info'), // info | warn | error
    messageId: text('message_id'),
    mailboxId: text('mailbox_id'),
    domainId: text('domain_id'),
    sessionId: text('session_id'),
    summary: text('summary').notNull(),
    metadataJson: text('metadata_json').notNull().default('{}'),
    createdAt: text('created_at').notNull().default(nowIso),
  },
  (t) => [
    index('mail_events_created_idx').on(t.createdAt, t.id),
    index('mail_events_type_idx').on(t.eventType),
    index('mail_events_mailbox_idx').on(t.mailboxId),
  ],
);

export const mailSmtpSessions = sqliteTable(
  'mail_smtp_sessions',
  {
    id: text('id').primaryKey(),
    remoteAddress: text('remote_address'),
    clientHostname: text('client_hostname'),
    secure: integer('secure', { mode: 'boolean' }).notNull().default(false),
    authUser: text('auth_user'),
    envelopeFrom: text('envelope_from').notNull().default(''),
    recipientCount: integer('recipient_count').notNull().default(0),
    acceptedCount: integer('accepted_count').notNull().default(0),
    rejectedCount: integer('rejected_count').notNull().default(0),
    status: text('status').notNull().default('completed'), // completed | rejected | error
    errorSummary: text('error_summary'),
    startedAt: text('started_at').notNull().default(nowIso),
    endedAt: text('ended_at'),
  },
  (t) => [index('mail_smtp_sessions_started_idx').on(t.startedAt)],
);
