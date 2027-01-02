import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pidusage from 'pidusage';
import { DEFAULT_GATEWAY_PORT, DEFAULT_HOST, DEFAULT_MAIL_PORT, DEFAULT_WEB_PORT } from '@/config/constants';
import { getInstalledVersion } from '@/config/version';
import { checkDatabaseIntegrity, getDatabaseFileSizeBytes } from '@/server/database/client';
import { ensureDatabaseReady } from '@/server/database/migrate';
import { getQueueStats } from '@/server/jobs/queue';
import { listMailboxes } from '@/server/mail/routing';
import { getMailSettings } from '@/server/mail/settings';
import { getMailOverview } from '@/server/mail/deliveries';
import { isPidAlive } from '@/server/platforms';
import { isPortListening, isRuntimeRunning } from '@/server/runtime/supervisor';
import { getAppPaths, getDirectorySizeBytes } from '@/server/storage/paths';
import { runServiceDoctor } from '@/server/services';
import type { DiagnosticCheckRow, ProcessMetricRow, RuntimeSnapshot, TuiMode } from '../types';

function formatDuration(ms: number | null): string | null {
  if (ms === null || ms < 0) return null;
  const sec = Math.floor(ms / 1000);
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) return `${String(h).padStart(2, '0')}h ${String(m).padStart(2, '0')}m`;
  if (m > 0) return `${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s`;
  return `${s}s`;
}

async function samplePidMetrics(pids: number[]): Promise<Map<number, { cpu: number; memMb: number }>> {
  const valid = pids.filter((p) => Number.isInteger(p) && p > 0);
  const map = new Map<number, { cpu: number; memMb: number }>();
  if (valid.length === 0) return map;
  try {
    const stats = await pidusage(valid);
    for (const [k, v] of Object.entries(stats)) {
      if (v) {
        map.set(Number(k), {
          cpu: Number(v.cpu.toFixed(1)),
          memMb: Number((v.memory / (1024 * 1024)).toFixed(1)),
        });
      }
    }
  } catch {
    // Gracefully show unavailable metrics when OS blocks inspection
  }
  return map;
}

interface DevSessionMeta {
  mode: 'dev';
  launcherPid: number;
  startedAt: string;
  host: string;
  webPort: number;
  gatewayPort: number;
  mailPort: number;
  mailEnabled: boolean;
  pids: Partial<Record<'web' | 'worker' | 'gateway' | 'mail', number | null>>;
}

function readLiveDevSession(runtimeDir: string): DevSessionMeta | null {
  const file = path.join(runtimeDir, 'dev-session.json');
  if (!fs.existsSync(file)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as DevSessionMeta;
    if (parsed.launcherPid && isPidAlive(parsed.launcherPid)) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export async function collectRuntimeSnapshot(mode: TuiMode, customDataDir?: string): Promise<RuntimeSnapshot> {
  const paths = getAppPaths(customDataDir);
  const runtime = isRuntimeRunning(paths.root);
  const devSession = readLiveDevSession(paths.runtimeDir);
  const host = devSession?.host ?? runtime.meta?.host ?? process.env.HOSTQUBIX_HOST ?? DEFAULT_HOST;
  const webPort = devSession?.webPort ?? runtime.meta?.webPort ?? Number(process.env.HOSTQUBIX_WEB_PORT || DEFAULT_WEB_PORT);
  const gatewayPort = devSession?.gatewayPort ?? runtime.meta?.gatewayPort ?? Number(process.env.HOSTQUBIX_GATEWAY_PORT || DEFAULT_GATEWAY_PORT);
  const mailPort = devSession?.mailPort ?? runtime.meta?.mailPort ?? Number(process.env.CONNECT_MAIL_PORT || DEFAULT_MAIL_PORT);

  const [webListening, gwListening, mailListening] = await Promise.all([
    isPortListening(host, webPort, 300),
    isPortListening(host, gatewayPort, 300),
    isPortListening(host, mailPort, 300),
  ]);

  let dbIntegrity = 'uninitialized';
  let dbSizeBytes = 0;
  let walSizeBytes = 0;
  let queuePending = 0;
  let queueRunning = 0;
  let queueFailed = 0;
  let queuePaused = false;
  let activeProjects = 0;
  let activeTunnels = 0;
  let mailOverview: ReturnType<typeof getMailOverview> | null = null;
  let mailboxes: ReturnType<typeof listMailboxes> = [];
  let mailSettings: ReturnType<typeof getMailSettings> | null = null;

  try {
    if (fs.existsSync(paths.databaseFile)) {
      const { sqlite } = ensureDatabaseReady();
      dbIntegrity = checkDatabaseIntegrity(sqlite).result;
      dbSizeBytes = getDatabaseFileSizeBytes(paths.root);
      const walPath = `${paths.databaseFile}-wal`;
      if (fs.existsSync(walPath)) walSizeBytes = fs.statSync(walPath).size;

      const qs = getQueueStats();
      queuePending = qs.counts.pending ?? 0;
      queueRunning = qs.counts.running ?? 0;
      queueFailed = qs.counts.failed ?? 0;
      queuePaused = qs.paused;

      try {
        activeProjects = (sqlite.prepare('SELECT COUNT(*) as cnt FROM projects').get() as { cnt: number }).cnt;
        activeTunnels = (sqlite.prepare("SELECT COUNT(*) as cnt FROM cloudflare_tunnels WHERE status = 'healthy'").get() as { cnt: number }).cnt;
      } catch {
        // ignore optional table errors
      }

      mailOverview = getMailOverview();
      mailboxes = listMailboxes();
      mailSettings = getMailSettings();
    }
  } catch {
    dbIntegrity = 'error';
  }

  const comps = runtime.meta?.components;
  const workerLockPath = path.join(paths.runtimeDir, 'worker.pid');
  let workerLockPid: number | null = null;
  if (fs.existsSync(workerLockPath)) {
    const raw = Number(fs.readFileSync(workerLockPath, 'utf8').trim());
    if (Number.isInteger(raw) && raw > 0 && isPidAlive(raw)) workerLockPid = raw;
  }

  const resolvedPids: Record<'web' | 'worker' | 'gateway' | 'mail', number | null> = {
    web: devSession?.pids?.web ?? (runtime.running ? comps?.web?.pid ?? null : null),
    worker: devSession?.pids?.worker ?? workerLockPid ?? (runtime.running ? comps?.worker?.pid ?? null : null),
    gateway: devSession?.pids?.gateway ?? (runtime.running ? comps?.gateway?.pid ?? null : null),
    mail: devSession?.pids?.mail ?? (runtime.running ? comps?.mail?.pid ?? null : null),
  };

  const pidList = Object.values(resolvedPids).filter(
    (p): p is number => typeof p === 'number' && p > 0 && isPidAlive(p),
  );
  const pidStats = await samplePidMetrics(pidList);

  const makeRow = (
    key: 'web' | 'worker' | 'gateway' | 'mail',
    service: string,
    listening: boolean | null,
    address: string,
  ): ProcessMetricRow => {
    const c = runtime.running ? comps?.[key] : undefined;
    const rawPid = resolvedPids[key];
    const pid = rawPid && isPidAlive(rawPid) ? rawPid : null;
    const metric = pid ? pidStats.get(pid) : undefined;
    const isLive = Boolean(pid) || listening === true;
    const status = isLive
      ? 'running'
      : c?.status === 'crashed' || c?.status === 'restarting'
        ? c.status
        : 'stopped';
    const startedIso = devSession && pid
      ? devSession.startedAt
      : isLive && c?.startedAt
        ? c.startedAt
        : null;
    return {
      key,
      service,
      status,
      pid,
      cpuPercent: metric?.cpu ?? null,
      memoryMb: metric?.memMb ?? null,
      // Only show uptime for actually running processes (never stale stopped timestamps!)
      uptime: isLive && startedIso ? formatDuration(Date.now() - Date.parse(startedIso)) : null,
      restarts: c?.restarts ?? 0,
      lastError: c?.lastError ?? null,
      address,
    };
  };

  const effectiveRunning = runtime.running || Boolean(devSession);
  const effectivePid = runtime.running
    ? runtime.meta?.supervisorPid ?? null
    : devSession?.launcherPid ?? null;
  const effectiveStartedAt = runtime.running
    ? runtime.meta?.startedAt ?? null
    : devSession?.startedAt ?? null;

  return {
    version: getInstalledVersion(),
    nodeVersion: process.version,
    osLabel: os.type(),
    arch: os.arch(),
    dataDir: paths.root,
    cwd: process.cwd(),
    mode,
    supervisorRunning: effectiveRunning,
    supervisorPid: effectivePid,
    supervisorUptime: effectiveRunning && effectiveStartedAt
      ? formatDuration(Date.now() - Date.parse(effectiveStartedAt))
      : null,
    dashboardUrl: `http://${host}:${webPort}`,
    gatewayUrl: `http://${host}:${gatewayPort}`,
    mailEndpoint: `${host}:${mailPort}`,
    mailListening,
    mailAuthMode: mailSettings?.authMode ?? 'none',
    mailTlsMode: mailSettings?.tlsMode ?? 'off',
    mailPolicy: mailSettings?.unknownRecipientPolicy ?? 'capture_all',
    mailMaxSizeMb: mailSettings?.maxSizeMb ?? 25,
    mailTotalMessages: mailOverview?.counts.totalMessages ?? 0,
    mailUnreadMessages: mailOverview?.counts.unreadCount ?? 0,
    mailReceivedToday: mailOverview?.counts.receivedToday ?? 0,
    mailStorageBytes: mailOverview?.counts.storageBytes ?? 0,
    mailErrorCount: mailOverview?.counts.errorCountToday ?? 0,
    mailboxes: mailboxes.slice(0, 8).map((m) => ({
      id: m.id,
      address: m.address,
      displayName: m.displayName,
      totalMessages: m.totalMessages,
      unreadCount: m.unreadCount,
      status: m.status,
    })),
    queuePending,
    queueRunning,
    queueFailed,
    queuePaused,
    dbIntegrity,
    dbSizeBytes,
    walSizeBytes,
    activeProjects,
    activeTunnels,
    systemCpuPercent: null,
    totalMemoryMb: Math.round(os.totalmem() / (1024 * 1024)),
    freeMemoryMb: Math.round(os.freemem() / (1024 * 1024)),
    logStorageBytes: getDirectorySizeBytes(paths.logsDir),
    systemUptimeSec: Math.round(os.uptime()),
    processes: [
      makeRow('web', 'Web', webListening, `${host}:${webPort}`),
      makeRow('worker', 'Worker', null, 'Background'),
      makeRow('gateway', 'Gateway', gwListening, `${host}:${gatewayPort}`),
      makeRow('mail', 'SMTP Mail', mailListening, `${host}:${mailPort}`),
    ],
  };
}

export async function runQuickDiagnostics(snap: RuntimeSnapshot): Promise<DiagnosticCheckRow[]> {
  const majorNode = Number(process.versions.node.split('.')[0]);
  const svcChecks = runServiceDoctor('user').map((c) => ({
    check: c.check,
    status: c.status as DiagnosticCheckRow['status'],
    message: c.message,
  }));

  return [
    { check: 'node-version', status: majorNode >= 24 ? 'PASS' : 'ERROR', message: `Node.js ${snap.nodeVersion}` },
    { check: 'supervisor', status: snap.supervisorRunning ? 'PASS' : 'WARNING', message: snap.supervisorRunning ? `PID ${snap.supervisorPid}` : 'Stopped (offline viewing mode)' },
    { check: 'database', status: snap.dbIntegrity === 'ok' ? 'PASS' : 'WARNING', message: `SQLite integrity: ${snap.dbIntegrity}` },
    { check: 'web-listener', status: snap.processes[0]?.status === 'running' ? 'PASS' : 'WARNING', message: snap.dashboardUrl },
    { check: 'gateway-listener', status: snap.processes[2]?.status === 'running' ? 'PASS' : 'WARNING', message: snap.gatewayUrl },
    { check: 'smtp-listener', status: snap.mailListening ? 'PASS' : 'WARNING', message: snap.mailEndpoint },
    ...svcChecks,
  ];
}
