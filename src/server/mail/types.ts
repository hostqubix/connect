import { z } from 'zod';

export const mailChaosSchema = z.object({
  enabled: z.boolean().default(false),
  delayMs: z.number().int().min(0).max(30_000).default(0),
  rejectConnections: z.boolean().default(false),
  errorMode: z.enum(['none', 'temporary_4xx', 'permanent_5xx']).default('none'),
  errorProbability: z.number().min(0).max(1).default(1),
  errorMessage: z.string().max(200).default('Simulated SMTP failure'),
});

export type MailChaosConfig = z.infer<typeof mailChaosSchema>;

export const mailRoutingRuleSchema = z.object({
  id: z.string().min(1).max(64),
  projectId: z.string().min(1).max(128),
  matchField: z.enum(['to', 'from', 'subject', 'envelope_to']).default('to'),
  pattern: z.string().min(1).max(200),
});

export type MailRoutingRule = z.infer<typeof mailRoutingRuleSchema>;

export const mailSettingsPatchSchema = z.object({
  enabled: z.boolean().optional(),
  host: z.string().min(1).max(120).optional(),
  port: z.number().int().min(1).max(65535).optional(),
  hostname: z.string().min(1).max(120).optional(),
  allowRemote: z.boolean().optional(),
  maxSizeMb: z.number().int().min(1).max(100).optional(),
  maxRecipients: z.number().int().min(1).max(500).optional(),
  maxConnections: z.number().int().min(1).max(500).optional(),
  maxMessages: z.number().int().min(10).max(50_000).optional(),
  maxStorageMb: z.number().int().min(10).max(50_000).optional(),
  retentionDays: z.number().int().min(1).max(3650).optional(),
  trashRetentionDays: z.number().int().min(1).max(365).optional(),
  unknownRecipientPolicy: z.enum(['capture_all', 'catch_all', 'strict']).optional(),
  autoCreateMailbox: z.boolean().optional(),
  defaultDomainId: z.string().max(128).nullable().optional(),
  ipAllowlist: z.array(z.string().min(1).max(64)).max(100).optional(),
  rateLimitPerMinute: z.number().int().min(10).max(10_000).optional(),
  tlsMode: z.enum(['off', 'starttls', 'implicit']).optional(),
  tlsCertPath: z.string().max(500).nullable().optional(),
  tlsKeyPath: z.string().max(500).nullable().optional(),
  authMode: z.enum(['none', 'accept_any', 'required']).optional(),
  authUsername: z.string().max(120).nullable().optional(),
  authPassword: z.string().max(256).nullable().optional(),
  chaos: mailChaosSchema.partial().optional(),
  routingRules: z.array(mailRoutingRuleSchema).max(100).optional(),
  relayEnabled: z.boolean().optional(),
  relayHost: z.string().max(255).nullable().optional(),
  relayPort: z.number().int().min(1).max(65535).optional(),
  relaySecure: z.boolean().optional(),
  relayUsername: z.string().max(255).nullable().optional(),
  relayPassword: z.string().max(256).nullable().optional(),
  relayAllowlist: z.array(z.string().email().max(254)).max(100).optional(),
});

export type MailSettingsPatch = z.infer<typeof mailSettingsPatchSchema>;

export interface ResolvedMailSettings {
  id: string;
  enabled: boolean;
  host: string;
  port: number;
  hostname: string;
  allowRemote: boolean;
  maxSizeMb: number;
  maxRecipients: number;
  maxConnections: number;
  maxMessages: number;
  maxStorageMb: number;
  retentionDays: number;
  trashRetentionDays: number;
  unknownRecipientPolicy: 'capture_all' | 'catch_all' | 'strict';
  autoCreateMailbox: boolean;
  defaultDomainId: string | null;
  ipAllowlist: string[];
  rateLimitPerMinute: number;
  tlsMode: 'off' | 'starttls' | 'implicit';
  tlsCertPath: string | null;
  tlsKeyPath: string | null;
  authMode: 'none' | 'accept_any' | 'required';
  authUsername: string | null;
  hasAuthPassword: boolean;
  chaos: MailChaosConfig;
  routingRules: MailRoutingRule[];
  relayEnabled: boolean;
  relayHost: string | null;
  relayPort: number;
  relaySecure: boolean;
  relayUsername: string | null;
  hasRelayPassword: boolean;
  relayAllowlist: string[];
  updatedAt: string;
}

export interface MailAnalysisIssue {
  code: string;
  severity: 'info' | 'warning' | 'error';
  message: string;
}

export interface MailAnalysisResult {
  score: number;
  hasHtml: boolean;
  hasText: boolean;
  htmlSizeBytes: number;
  textSizeBytes: number;
  attachmentTotalBytes: number;
  imageCount: number;
  remoteImageCount: number;
  missingAltCount: number;
  linkCount: number;
  suspiciousLinks: string[];
  issues: MailAnalysisIssue[];
}

export interface MailMimeNode {
  part: string;
  contentType: string;
  sizeBytes?: number;
  filename?: string;
  disposition?: string;
}

export interface MailAttachmentInfo {
  id: string;
  messageId: string;
  filename: string;
  contentType: string;
  contentId: string | null;
  contentDisposition: string;
  sizeBytes: number;
  sha256: string;
  isInline: boolean;
  downloadUrl: string;
}

export interface MailMessageSummary {
  id: string;
  projectId: string | null;
  fromAddress: string;
  fromName: string;
  fromHeader: string;
  toHeader: string;
  toAddresses: string[];
  smtpEnvelopeFrom: string;
  smtpEnvelopeTo: string[];
  subject: string;
  snippet: string;
  sizeBytes: number;
  isRead: boolean;
  isStarred: boolean;
  tags: string[];
  attachmentCount: number;
  hasRemoteImages: boolean;
  receivedAt: string;
  createdAt: string;
}

export interface MailMessageDetail extends MailMessageSummary {
  ccHeader: string;
  bccHeader: string;
  replyToHeader: string;
  messageIdHeader: string | null;
  dateHeader: string | null;
  htmlBody: string | null;
  sanitizedHtml: string | null;
  textBody: string | null;
  headers: Record<string, string | string[]>;
  mimeStructure: MailMimeNode[];
  analysis: MailAnalysisResult;
  sessionMeta: Record<string, unknown>;
  attachments: MailAttachmentInfo[];
  rawUrl: string;
}

export interface MailStats {
  totalMessages: number;
  unreadCount: number;
  starredCount: number;
  receivedToday: number;
  totalAttachments: number;
  storageBytes: number;
  rawStorageBytes: number;
  attachmentsStorageBytes: number;
  tags: Array<{ tag: string; count: number }>;
  recentErrors: number;
}

export const mailBulkActionSchema = z.object({
  action: z.enum(['mark_read', 'mark_unread', 'star', 'unstar', 'delete', 'add_tag', 'remove_tag', 'assign_project']),
  ids: z.array(z.string().min(1).max(128)).min(1).max(500),
  tag: z.string().trim().min(1).max(40).optional(),
  projectId: z.string().max(128).nullable().optional(),
});

export const mailSendTestSchema = z.object({
  kind: z.enum(['text', 'html', 'attachment', 'multipart']).default('multipart'),
  from: z.string().email().max(254).default('sender@example.test'),
  to: z.string().email().max(254).default('developer@example.test'),
  cc: z.string().email().max(254).optional(),
  bcc: z.string().email().max(254).optional(),
  subject: z.string().max(300).optional(),
  body: z.string().max(50_000).optional(),
});

export const mailRelaySchema = z.object({
  to: z.string().email().max(254),
  confirm: z.literal(true),
});

export const DEFAULT_CHAOS_CONFIG: MailChaosConfig = {
  enabled: false,
  delayMs: 0,
  rejectConnections: false,
  errorMode: 'none',
  errorProbability: 1,
  errorMessage: 'Simulated SMTP failure',
};

// === V2 Multi-Mailbox Schemas ===

export const DOMAIN_NAME_RE = /^(localhost|[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+)$/;
export const USERNAME_RE = /^[a-z0-9][a-z0-9._+-]{0,62}$/;

export const mailDomainCreateSchema = z.object({
  name: z.string().trim().toLowerCase().regex(DOMAIN_NAME_RE, 'Enter a valid local domain (e.g., myproject.test or localhost).'),
  projectId: z.string().max(128).nullable().optional(),
  description: z.string().max(300).nullable().optional(),
  status: z.enum(['active', 'disabled']).default('active'),
  isDefault: z.boolean().default(false),
  unknownRecipientPolicy: z.enum(['capture_all', 'catch_all', 'strict']).default('capture_all'),
  catchAllMailboxId: z.string().max(128).nullable().optional(),
});

export const mailDomainPatchSchema = mailDomainCreateSchema.partial();

export const mailMailboxCreateSchema = z.object({
  displayName: z.string().trim().min(1).max(120),
  username: z.string().trim().toLowerCase().regex(USERNAME_RE, 'Username may contain lowercase letters, numbers, dots, underscores, plus, or hyphens.'),
  domainId: z.string().min(1).max(128),
  description: z.string().max(300).nullable().optional(),
  projectId: z.string().max(128).nullable().optional(),
  status: z.enum(['active', 'disabled']).default('active'),
  retentionDays: z.number().int().min(1).max(3650).default(30),
  maxMessages: z.number().int().min(10).max(50_000).default(500),
  storageQuotaMb: z.number().int().min(1).max(50_000).default(256),
  authUsername: z.string().max(120).nullable().optional(),
  authPassword: z.string().max(256).nullable().optional(),
});

export const mailMailboxPatchSchema = z.object({
  displayName: z.string().trim().min(1).max(120).optional(),
  description: z.string().max(300).nullable().optional(),
  projectId: z.string().max(128).nullable().optional(),
  status: z.enum(['active', 'disabled']).optional(),
  retentionDays: z.number().int().min(1).max(3650).optional(),
  maxMessages: z.number().int().min(10).max(50_000).optional(),
  storageQuotaMb: z.number().int().min(1).max(50_000).optional(),
  authUsername: z.string().max(120).nullable().optional(),
  authPassword: z.string().max(256).nullable().optional(),
});

export const mailAliasCreateSchema = z.object({
  domainId: z.string().min(1).max(128),
  username: z.string().trim().toLowerCase().regex(USERNAME_RE, 'Invalid alias local part.'),
  targetMailboxId: z.string().min(1).max(128),
  status: z.enum(['active', 'disabled']).default('active'),
  description: z.string().max(300).nullable().optional(),
});

export const mailAliasPatchSchema = z.object({
  targetMailboxId: z.string().min(1).max(128).optional(),
  status: z.enum(['active', 'disabled']).optional(),
  description: z.string().max(300).nullable().optional(),
});

export const mailDeliveryPatchSchema = z.object({
  isRead: z.boolean().optional(),
  isStarred: z.boolean().optional(),
  isArchived: z.boolean().optional(),
  isTrashed: z.boolean().optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
});

export const mailDeliveryBulkSchema = z.object({
  action: z.enum([
    'mark_read', 'mark_unread', 'star', 'unstar', 'archive', 'unarchive',
    'trash', 'restore', 'delete', 'add_tag', 'remove_tag',
  ]),
  ids: z.array(z.string().min(1).max(128)).min(1).max(500),
  tag: z.string().trim().min(1).max(40).optional(),
});

export interface MailDomainInfo {
  id: string;
  name: string;
  projectId: string | null;
  status: 'active' | 'disabled';
  isDefault: boolean;
  unknownRecipientPolicy: 'capture_all' | 'catch_all' | 'strict';
  catchAllMailboxId: string | null;
  description: string | null;
  mailboxCount: number;
  aliasCount: number;
  messageCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface MailMailboxInfo {
  id: string;
  domainId: string;
  domainName: string;
  projectId: string | null;
  username: string;
  address: string;
  displayName: string;
  description: string | null;
  status: 'active' | 'disabled';
  isSystem: boolean;
  retentionDays: number;
  maxMessages: number;
  storageQuotaMb: number;
  authUsername: string | null;
  hasAuthPassword: boolean;
  totalMessages: number;
  unreadCount: number;
  storageBytes: number;
  lastReceivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MailAliasInfo {
  id: string;
  domainId: string;
  domainName: string;
  address: string;
  targetMailboxId: string;
  targetMailboxAddress: string;
  status: 'active' | 'disabled';
  description: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MailDeliverySummary {
  deliveryId: string;
  messageId: string;
  mailboxId: string;
  mailboxAddress: string;
  mailboxDisplayName: string;
  domainName: string;
  originalRecipient: string;
  resolvedRecipient: string;
  routingReason: string;
  fromAddress: string;
  fromName: string;
  fromHeader: string;
  toHeader: string;
  subject: string;
  snippet: string;
  sizeBytes: number;
  attachmentCount: number;
  hasRemoteImages: boolean;
  isRead: boolean;
  isStarred: boolean;
  isArchived: boolean;
  isTrashed: boolean;
  tags: string[];
  deliveredAt: string;
  receivedAt: string;
}

export interface MailDeliveryDetail extends MailDeliverySummary {
  smtpEnvelopeFrom: string;
  smtpEnvelopeTo: string[];
  ccHeader: string;
  bccHeader: string;
  replyToHeader: string;
  messageIdHeader: string | null;
  dateHeader: string | null;
  htmlBody: string | null;
  sanitizedHtml: string | null;
  textBody: string | null;
  headers: Record<string, string | string[]>;
  mimeStructure: MailMimeNode[];
  analysis: MailAnalysisResult;
  sessionMeta: Record<string, unknown>;
  attachments: MailAttachmentInfo[];
  rawUrl: string;
  prevDeliveryId: string | null;
  nextDeliveryId: string | null;
}
