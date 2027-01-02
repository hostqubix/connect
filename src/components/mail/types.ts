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
  issues: Array<{ code: string; severity: 'info' | 'warning' | 'error'; message: string }>;
}

export interface MailMimeNode {
  part: string;
  contentType: string;
  sizeBytes?: number;
  filename?: string;
  disposition?: string;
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

export interface MailChaosConfig {
  enabled: boolean;
  delayMs: number;
  rejectConnections: boolean;
  errorMode: 'none' | 'temporary_4xx' | 'permanent_5xx';
  errorProbability: number;
  errorMessage: string;
}

export interface MailRoutingRule {
  id: string;
  projectId: string;
  matchField: 'to' | 'from' | 'subject' | 'envelope_to';
  pattern: string;
}

export interface MailSettingsData {
  id: string;
  enabled: boolean;
  host: string;
  port: number;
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

export interface MailStatusData {
  enabled: boolean;
  listening: boolean;
  host: string;
  port: number;
  tlsMode: string;
  authMode: string;
  allowRemote: boolean;
  chaosEnabled: boolean;
  stats: MailStats;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}
