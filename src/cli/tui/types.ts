export type TuiScreenId =
  | 'overview'
  | 'web'
  | 'worker'
  | 'gateway'
  | 'mail'
  | 'cloudflare'
  | 'database'
  | 'system'
  | 'errors'
  | 'diagnostics';

export type TuiMode = 'dev' | 'attach';

export type LogLevel = 'trace' | 'debug' | 'info' | 'success' | 'warn' | 'error' | 'fatal';

export interface LogEntry {
  id: string;
  sourceId: string;
  timestamp: string;
  level: LogLevel;
  event?: string;
  message: string;
  raw: string;
  metadata?: Record<string, unknown>;
}

export interface LogSourceDef {
  id: TuiScreenId;
  key: string;
  label: string;
  subtitle: string;
  color: string;
  fileNames: string[];
}

export interface ProcessMetricRow {
  service: string;
  key: 'web' | 'worker' | 'gateway' | 'mail';
  status: string;
  pid: number | null;
  cpuPercent: number | null;
  memoryMb: number | null;
  uptime: string | null;
  restarts: number;
  lastError: string | null;
  address: string;
}

export interface MailboxStatRow {
  id: string;
  address: string;
  displayName: string;
  totalMessages: number;
  unreadCount: number;
  status: string;
}

export interface DiagnosticCheckRow {
  check: string;
  status: 'PASS' | 'WARNING' | 'ERROR' | 'SKIPPED';
  message: string;
}

export interface RuntimeSnapshot {
  version: string;
  nodeVersion: string;
  osLabel: string;
  arch: string;
  dataDir: string;
  cwd: string;
  mode: TuiMode;
  supervisorRunning: boolean;
  supervisorPid: number | null;
  supervisorUptime: string | null;
  dashboardUrl: string;
  gatewayUrl: string;
  mailEndpoint: string;
  mailListening: boolean;
  mailAuthMode: string;
  mailTlsMode: string;
  mailPolicy: string;
  mailMaxSizeMb: number;
  mailTotalMessages: number;
  mailUnreadMessages: number;
  mailReceivedToday: number;
  mailStorageBytes: number;
  mailErrorCount: number;
  mailboxes: MailboxStatRow[];
  queuePending: number;
  queueRunning: number;
  queueFailed: number;
  queuePaused: boolean;
  dbIntegrity: string;
  dbSizeBytes: number;
  walSizeBytes: number;
  activeProjects: number;
  activeTunnels: number;
  systemCpuPercent: number | null;
  totalMemoryMb: number;
  freeMemoryMb: number;
  logStorageBytes: number;
  systemUptimeSec: number;
  processes: ProcessMetricRow[];
}
