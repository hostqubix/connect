import fs from 'node:fs';
import path from 'node:path';
import { ensureDatabaseReady } from '@/server/database/migrate';
import { getAppPaths, getDirectorySizeBytes } from './paths';

export type ClearCategoryId =
  | 'logs'
  | 'app_logs'
  | 'audit_logs'
  | 'cloudflare_logs'
  | 'traffic'
  | 'mail'
  | 'webhooks'
  | 'monitoring'
  | 'jobs'
  | 'cache';

export interface ClearCategoryDef {
  id: ClearCategoryId;
  label: string;
  description: string;
  defaultSelected: boolean;
}

export interface ClearCategoryStatus extends ClearCategoryDef {
  itemCount: number;
  sizeBytes: number;
}

export interface ClearExecutionResult {
  dryRun: boolean;
  selected: ClearCategoryId[];
  cleared: Array<{ id: ClearCategoryId; label: string; removedCount: number; freedBytes: number }>;
  totalRemoved: number;
  totalFreedBytes: number;
  preservedNote: string;
}

export const PRESERVED_NOTE =
  'Preserved: credentials, encryption keys, users/2FA, Cloudflare accounts & tunnels, projects, webhook endpoints, monitors, email domains, mailboxes, aliases, and settings.';

export const CLEAR_CATEGORIES: ClearCategoryDef[] = [
  { id: 'logs', label: 'Log files', description: 'Truncate runtime/dev log files in logs/*.log (safe while running)', defaultSelected: true },
  { id: 'app_logs', label: 'App & system DB logs', description: 'application_logs, process_logs, connector_logs, installation_logs, sync runs', defaultSelected: true },
  { id: 'audit_logs', label: 'Auth & security DB logs', description: 'authentication_logs, security_logs, audit_logs (keeps users & sessions)', defaultSelected: false },
  { id: 'cloudflare_logs', label: 'Cloudflare API logs', description: 'api_request_logs & api_request_attempts (keeps accounts, zones, tunnels)', defaultSelected: true },
  { id: 'traffic', label: 'HTTP traffic & payloads', description: 'traffic_requests, payloads, aggregates, and payloads/ directory', defaultSelected: true },
  { id: 'mail', label: 'Captured emails & attachments', description: 'Emails, deliveries, attachments & raw .eml (keeps domains, mailboxes & aliases)', defaultSelected: true },
  { id: 'webhooks', label: 'Received webhook events', description: 'webhook_events (keeps configured webhook endpoints)', defaultSelected: true },
  { id: 'monitoring', label: 'Health check history', description: 'Check results, attempts & incidents (keeps monitor definitions)', defaultSelected: true },
  { id: 'jobs', label: 'Completed/failed jobs', description: 'Finished background_jobs, job_logs & job_attempts (keeps pending/running)', defaultSelected: true },
  { id: 'cache', label: 'Cache & temp files', description: 'cache/, spool/, and downloads/ directories', defaultSelected: true },
];

export const ALL_CLEAR_CATEGORY_IDS: ClearCategoryId[] = CLEAR_CATEGORIES.map((c) => c.id);

function countRows(sqlite: ReturnType<typeof ensureDatabaseReady>['sqlite'], table: string, whereSql = ''): number {
  try {
    const sqlStr = `SELECT COUNT(*) as cnt FROM "${table}"${whereSql ? ` WHERE ${whereSql}` : ''}`;
    return (sqlite.prepare(sqlStr).get() as { cnt: number }).cnt;
  } catch {
    return 0;
  }
}

function clearDirectoryContents(dirPath: string): { count: number; bytes: number } {
  if (!fs.existsSync(dirPath)) return { count: 0, bytes: 0 };
  let count = 0;
  const bytes = getDirectorySizeBytes(dirPath);
  for (const entry of fs.readdirSync(dirPath)) {
    const full = path.join(dirPath, entry);
    try {
      fs.rmSync(full, { recursive: true, force: true });
      count++;
    } catch {
      // ignore locked temp file
    }
  }
  return { count, bytes };
}

function truncateLogFiles(logsDir: string): { count: number; bytes: number } {
  if (!fs.existsSync(logsDir)) return { count: 0, bytes: 0 };
  let count = 0;
  let bytes = 0;
  for (const entry of fs.readdirSync(logsDir)) {
    const full = path.join(logsDir, entry);
    try {
      const stat = fs.statSync(full);
      if (!stat.isFile()) continue;
      if (stat.size > 0) {
        bytes += stat.size;
        // Truncate in place so open file descriptors from running dev/runtime processes remain valid
        fs.truncateSync(full, 0);
        count++;
      }
    } catch {
      // ignore
    }
  }
  return { count, bytes };
}

export function getClearCategoriesOverview(customDataDir?: string): ClearCategoryStatus[] {
  const paths = getAppPaths(customDataDir);
  const { sqlite } = ensureDatabaseReady();

  return CLEAR_CATEGORIES.map((def) => {
    let itemCount = 0;
    let sizeBytes = 0;

    switch (def.id) {
      case 'logs':
        if (fs.existsSync(paths.logsDir)) {
          const files = fs.readdirSync(paths.logsDir).filter((f) => {
            try { return fs.statSync(path.join(paths.logsDir, f)).isFile(); } catch { return false; }
          });
          itemCount = files.length;
          sizeBytes = getDirectorySizeBytes(paths.logsDir);
        }
        break;
      case 'app_logs':
        itemCount =
          countRows(sqlite, 'application_logs') +
          countRows(sqlite, 'process_logs') +
          countRows(sqlite, 'connector_logs') +
          countRows(sqlite, 'installation_logs') +
          countRows(sqlite, 'synchronization_runs');
        break;
      case 'audit_logs':
        itemCount =
          countRows(sqlite, 'authentication_logs') +
          countRows(sqlite, 'security_logs') +
          countRows(sqlite, 'audit_logs');
        break;
      case 'cloudflare_logs':
        itemCount = countRows(sqlite, 'api_request_logs') + countRows(sqlite, 'api_request_attempts');
        break;
      case 'traffic':
        itemCount = countRows(sqlite, 'traffic_requests') + countRows(sqlite, 'traffic_payloads');
        sizeBytes = getDirectorySizeBytes(paths.payloadsDir);
        break;
      case 'mail':
        itemCount =
          countRows(sqlite, 'mail_deliveries') +
          countRows(sqlite, 'mail_messages') +
          countRows(sqlite, 'mail_attachments') +
          countRows(sqlite, 'mail_events') +
          countRows(sqlite, 'mail_smtp_sessions');
        sizeBytes =
          getDirectorySizeBytes(paths.mailRawDir) +
          getDirectorySizeBytes(paths.mailAttachmentsDir) +
          getDirectorySizeBytes(paths.mailSpoolDir);
        break;
      case 'webhooks':
        itemCount = countRows(sqlite, 'webhook_events');
        break;
      case 'monitoring':
        itemCount =
          countRows(sqlite, 'health_check_results') +
          countRows(sqlite, 'health_check_attempts') +
          countRows(sqlite, 'health_incidents') +
          countRows(sqlite, 'health_status_events');
        break;
      case 'jobs':
        itemCount =
          countRows(sqlite, 'job_logs') +
          countRows(sqlite, 'job_attempts') +
          countRows(sqlite, 'background_jobs', "status NOT IN ('pending', 'running')");
        break;
      case 'cache':
        sizeBytes =
          getDirectorySizeBytes(paths.cacheDir) +
          getDirectorySizeBytes(paths.spoolDir) +
          getDirectorySizeBytes(paths.downloadsDir);
        for (const d of [paths.cacheDir, paths.spoolDir, paths.downloadsDir]) {
          if (fs.existsSync(d)) itemCount += fs.readdirSync(d).length;
        }
        break;
    }

    return { ...def, itemCount, sizeBytes };
  });
}

function deleteTable(sqlite: ReturnType<typeof ensureDatabaseReady>['sqlite'], table: string, whereSql = ''): number {
  try {
    const res = sqlite.prepare(`DELETE FROM "${table}"${whereSql ? ` WHERE ${whereSql}` : ''}`).run();
    return res.changes;
  } catch {
    return 0;
  }
}

export function executeClearCategories(
  categoryIds: ClearCategoryId[],
  options: { dryRun?: boolean; customDataDir?: string } = {},
): ClearExecutionResult {
  const uniqueIds = Array.from(new Set(categoryIds)).filter((id) => ALL_CLEAR_CATEGORY_IDS.includes(id));
  const dryRun = Boolean(options.dryRun);
  const paths = getAppPaths(options.customDataDir);
  const overview = getClearCategoriesOverview(options.customDataDir);
  const statusMap = new Map(overview.map((c) => [c.id, c]));

  if (dryRun) {
    const cleared = uniqueIds.map((id) => {
      const s = statusMap.get(id)!;
      return { id, label: s.label, removedCount: s.itemCount, freedBytes: s.sizeBytes };
    });
    return {
      dryRun: true,
      selected: uniqueIds,
      cleared,
      totalRemoved: cleared.reduce((a, b) => a + b.removedCount, 0),
      totalFreedBytes: cleared.reduce((a, b) => a + b.freedBytes, 0),
      preservedNote: PRESERVED_NOTE,
    };
  }

  const { sqlite } = ensureDatabaseReady();
  const cleared: ClearExecutionResult['cleared'] = [];

  for (const id of uniqueIds) {
    const def = CLEAR_CATEGORIES.find((c) => c.id === id)!;
    let removedCount = 0;
    let freedBytes = 0;

    switch (id) {
      case 'logs': {
        const res = truncateLogFiles(paths.logsDir);
        removedCount = res.count;
        freedBytes = res.bytes;
        break;
      }
      case 'app_logs':
        removedCount =
          deleteTable(sqlite, 'application_logs') +
          deleteTable(sqlite, 'process_logs') +
          deleteTable(sqlite, 'connector_logs') +
          deleteTable(sqlite, 'installation_logs') +
          deleteTable(sqlite, 'synchronization_items') +
          deleteTable(sqlite, 'synchronization_runs');
        break;
      case 'audit_logs':
        removedCount =
          deleteTable(sqlite, 'authentication_logs') +
          deleteTable(sqlite, 'security_logs') +
          deleteTable(sqlite, 'audit_logs');
        break;
      case 'cloudflare_logs':
        removedCount =
          deleteTable(sqlite, 'api_request_attempts') +
          deleteTable(sqlite, 'api_request_logs');
        break;
      case 'traffic': {
        removedCount =
          deleteTable(sqlite, 'traffic_payloads') +
          deleteTable(sqlite, 'traffic_requests') +
          deleteTable(sqlite, 'traffic_minute_statistics') +
          deleteTable(sqlite, 'traffic_hourly_statistics') +
          deleteTable(sqlite, 'traffic_daily_statistics');
        const dirRes = clearDirectoryContents(paths.payloadsDir);
        freedBytes = dirRes.bytes;
        break;
      }
      case 'mail': {
        // Clears ONLY captured email data & events — preserves domains, mailboxes, aliases & SMTP settings!
        removedCount =
          deleteTable(sqlite, 'mail_deliveries') +
          deleteTable(sqlite, 'mail_attachments') +
          deleteTable(sqlite, 'mail_messages') +
          deleteTable(sqlite, 'mail_events') +
          deleteTable(sqlite, 'mail_smtp_sessions');
        const r1 = clearDirectoryContents(paths.mailRawDir);
        const r2 = clearDirectoryContents(paths.mailAttachmentsDir);
        const r3 = clearDirectoryContents(paths.mailSpoolDir);
        freedBytes = r1.bytes + r2.bytes + r3.bytes;
        // Reset last_received_at on preserved mailboxes
        try {
          sqlite.prepare('UPDATE mail_mailboxes SET last_received_at = NULL').run();
        } catch {
          // ignore
        }
        break;
      }
      case 'webhooks':
        removedCount = deleteTable(sqlite, 'webhook_events');
        break;
      case 'monitoring':
        removedCount =
          deleteTable(sqlite, 'health_check_attempts') +
          deleteTable(sqlite, 'health_check_results') +
          deleteTable(sqlite, 'health_status_events') +
          deleteTable(sqlite, 'health_incidents');
        break;
      case 'jobs':
        removedCount =
          deleteTable(sqlite, 'job_logs') +
          deleteTable(sqlite, 'job_attempts') +
          deleteTable(sqlite, 'background_jobs', "status NOT IN ('pending', 'running')");
        break;
      case 'cache': {
        const r1 = clearDirectoryContents(paths.cacheDir);
        const r2 = clearDirectoryContents(paths.spoolDir);
        const r3 = clearDirectoryContents(paths.downloadsDir);
        removedCount = r1.count + r2.count + r3.count;
        freedBytes = r1.bytes + r2.bytes + r3.bytes;
        break;
      }
    }

    cleared.push({ id, label: def.label, removedCount, freedBytes });
  }

  return {
    dryRun: false,
    selected: uniqueIds,
    cleared,
    totalRemoved: cleared.reduce((a, b) => a + b.removedCount, 0),
    totalFreedBytes: cleared.reduce((a, b) => a + b.freedBytes, 0),
    preservedNote: PRESERVED_NOTE,
  };
}
