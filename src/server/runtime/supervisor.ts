import { spawnSync, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { getInstalledPackageRoot, getInstalledVersion } from '@/config/version';
import { DEFAULT_GATEWAY_PORT, DEFAULT_HOST, DEFAULT_MAIL_PORT, DEFAULT_WEB_PORT } from '@/config/constants';
import { ensureDatabaseReady } from '@/server/database/migrate';
import { loadOrInitializeMasterKey } from '@/server/encryption/key-store';
import { isPidAlive, terminatePidGracefully } from '@/server/platforms';
import { ensureAppDirectories, getAppPaths } from '@/server/storage/paths';

export interface ProcessIdentity {
  pid: number;
  startTime: string | null;
  command: string | null;
}

export interface ManagedComponentState {
  name: 'web' | 'worker' | 'gateway' | 'mail';
  pid: number | null;
  status: 'starting' | 'running' | 'restarting' | 'crashed' | 'stopped';
  restarts: number;
  lastError: string | null;
  startedAt: string | null;
  port?: number;
}

export interface RuntimeMetadata {
  version: string;
  supervisorPid: number;
  supervisorStartTime: string | null;
  host: string;
  webPort: number;
  gatewayPort: number;
  mailPort?: number;
  startedAt: string;
  lastHeartbeatAt: string;
  status: 'running' | 'stopping' | 'stopped' | 'degraded';
  dataDir: string;
  packageRoot: string;
  components: Record<'web' | 'worker' | 'gateway' | 'mail', ManagedComponentState>;
}

export function getRuntimeMetadataPath(customDataDir?: string): string {
  return path.join(getAppPaths(customDataDir).runtimeDir, 'supervisor.json');
}

export function getRuntimeLockPath(customDataDir?: string): string {
  return getAppPaths(customDataDir).lockFile;
}

/**
 * Inspects OS process creation time and command line so PID reuse never fools
 * runtime locking or termination logic.
 */
export function getProcessIdentity(pid: number): ProcessIdentity | null {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  if (!isPidAlive(pid)) return null;

  try {
    if (process.platform === 'win32') {
      const res = spawnSync(
        'powershell',
        [
          '-NoProfile',
          '-Command',
          `$p = Get-CimInstance Win32_Process -Filter "ProcessId=${pid}"; if ($p) { "$($p.CreationDate)|$($p.CommandLine)" }`,
        ],
        { encoding: 'utf8', timeout: 4000, stdio: ['ignore', 'pipe', 'ignore'] },
      );
      if (res.status === 0 && res.stdout?.trim()) {
        const [startTime = null, ...rest] = res.stdout.trim().split('|');
        return { pid, startTime: startTime || null, command: rest.join('|') || null };
      }
      return { pid, startTime: null, command: null };
    }

    const res = spawnSync('ps', ['-o', 'lstart=,args=', '-p', String(pid)], {
      encoding: 'utf8',
      timeout: 3000,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    if (res.status !== 0 || !res.stdout?.trim()) {
      return { pid, startTime: null, command: null };
    }
    const line = res.stdout.trim();
    // macOS/Linux lstart is typically 5 space-separated tokens: "Fri Jan  1 18:00:00 2027"
    const match = line.match(/^([A-Z][a-z]{2}\s+[A-Z][a-z]{2}\s+\d+\s+\d{2}:\d{2}:\d{2}\s+\d{4})\s+(.*)$/);
    if (match) {
      return { pid, startTime: match[1] ?? null, command: match[2] ?? null };
    }
    return { pid, startTime: null, command: line };
  } catch {
    return { pid, startTime: null, command: null };
  }
}

export function isMatchingProcessIdentity(recorded: ProcessIdentity | null | undefined): boolean {
  if (!recorded || !recorded.pid || recorded.pid <= 0) return false;
  const live = getProcessIdentity(recorded.pid);
  if (!live) return false;
  if (recorded.startTime && live.startTime && recorded.startTime !== live.startTime) {
    return false;
  }
  return true;
}

export function acquireRuntimeLock(customDataDir?: string): { acquired: boolean; existing: ProcessIdentity | null } {
  const paths = ensureAppDirectories(customDataDir);
  const lockPath = paths.lockFile;

  if (fs.existsSync(lockPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(lockPath, 'utf8')) as ProcessIdentity;
      if (isMatchingProcessIdentity(parsed) && parsed.pid !== process.pid) {
        return { acquired: false, existing: parsed };
      }
      // Stale lock — clean it up
      fs.rmSync(lockPath, { force: true });
    } catch {
      fs.rmSync(lockPath, { force: true });
    }
  }

  const selfIdentity = getProcessIdentity(process.pid) ?? {
    pid: process.pid,
    startTime: null,
    command: process.argv.join(' '),
  };

  try {
    const fd = fs.openSync(lockPath, 'wx', 0o600);
    fs.writeFileSync(fd, JSON.stringify(selfIdentity, null, 2));
    fs.closeSync(fd);
    return { acquired: true, existing: null };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST') {
      return { acquired: false, existing: null };
    }
    throw err;
  }
}

export function releaseRuntimeLock(customDataDir?: string): void {
  const lockPath = getRuntimeLockPath(customDataDir);
  try {
    if (!fs.existsSync(lockPath)) return;
    const parsed = JSON.parse(fs.readFileSync(lockPath, 'utf8')) as ProcessIdentity;
    if (parsed.pid === process.pid) {
      fs.rmSync(lockPath, { force: true });
    }
  } catch {
    // ignore cleanup error
  }
}

export function readRuntimeMetadata(customDataDir?: string): RuntimeMetadata | null {
  const metaPath = getRuntimeMetadataPath(customDataDir);
  if (!fs.existsSync(metaPath)) return null;
  try {
    return JSON.parse(fs.readFileSync(metaPath, 'utf8')) as RuntimeMetadata;
  } catch {
    return null;
  }
}

export function writeRuntimeMetadata(meta: RuntimeMetadata, customDataDir?: string): void {
  const paths = ensureAppDirectories(customDataDir);
  const metaPath = path.join(paths.runtimeDir, 'supervisor.json');
  const tmp = `${metaPath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(meta, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, metaPath);
}

export function isRuntimeRunning(customDataDir?: string): { running: boolean; meta: RuntimeMetadata | null } {
  const meta = readRuntimeMetadata(customDataDir);
  if (!meta) return { running: false, meta: null };
  const alive = isMatchingProcessIdentity({
    pid: meta.supervisorPid,
    startTime: meta.supervisorStartTime,
    command: null,
  });
  return { running: alive && meta.status !== 'stopped', meta };
}

export function calculateBackoffMs(attempt: number, baseMs = 1000, maxMs = 30_000): number {
  const exp = Math.min(maxMs, baseMs * 2 ** Math.max(0, attempt));
  const jitter = Math.floor(Math.random() * Math.min(1000, exp * 0.25));
  return Math.min(maxMs, exp + jitter);
}

export async function isPortListening(host: string, port: number, timeoutMs = 600): Promise<boolean> {
  return new Promise((resolve) => {
    const sock = net.createConnection({ host, port });
    let done = false;
    const finish = (ok: boolean) => {
      if (done) return;
      done = true;
      sock.destroy();
      resolve(ok);
    };
    sock.setTimeout(timeoutMs);
    sock.on('connect', () => finish(true));
    sock.on('error', () => finish(false));
    sock.on('timeout', () => finish(false));
  });
}

export function resolvePackageRoot(): string {
  return getInstalledPackageRoot();
}

export interface SupervisorOptions {
  host?: string;
  webPort?: number;
  gatewayPort?: number;
  mailPort?: number;
  dataDir?: string;
  packageRoot?: string;
  maxRestartsInWindow?: number;
  crashWindowMs?: number;
}

/**
 * Runs the unified Connect Runtime Supervisor in the current process.
 * Manages Web, Worker, Gateway, and Mail with single-instance locking, heartbeat
 * reporting, bounded exponential backoff, crash-loop detection, and graceful shutdown.
 */
export async function runSupervisor(options: SupervisorOptions = {}): Promise<void> {
  const paths = ensureAppDirectories(options.dataDir);
  const host = options.host || process.env.HOSTQUBIX_HOST || DEFAULT_HOST;
  const webPort = options.webPort || Number(process.env.HOSTQUBIX_WEB_PORT || DEFAULT_WEB_PORT);
  const gatewayPort = options.gatewayPort || Number(process.env.HOSTQUBIX_GATEWAY_PORT || DEFAULT_GATEWAY_PORT);
  const mailPort = options.mailPort || Number(process.env.CONNECT_MAIL_PORT || DEFAULT_MAIL_PORT);
  const packageRoot = options.packageRoot || resolvePackageRoot();
  const maxRestartsInWindow = options.maxRestartsInWindow ?? 5;
  const crashWindowMs = options.crashWindowMs ?? 60_000;

  const lock = acquireRuntimeLock(paths.root);
  if (!lock.acquired) {
    const pidText = lock.existing?.pid ? ` (PID ${lock.existing.pid})` : '';
    throw new Error(`Another Connect runtime supervisor is already running${pidText}.`);
  }

  loadOrInitializeMasterKey(paths.root);
  ensureDatabaseReady();

  const selfId = getProcessIdentity(process.pid);
  const now = new Date().toISOString();

  const mailEnabled = process.env.CONNECT_MAIL_ENABLED !== 'false';
  const meta: RuntimeMetadata = {
    version: getInstalledVersion(),
    supervisorPid: process.pid,
    supervisorStartTime: selfId?.startTime ?? null,
    host,
    webPort,
    gatewayPort,
    mailPort,
    startedAt: now,
    lastHeartbeatAt: now,
    status: 'running',
    dataDir: paths.root,
    packageRoot,
    components: {
      web: { name: 'web', pid: null, status: 'starting', restarts: 0, lastError: null, startedAt: null, port: webPort },
      worker: { name: 'worker', pid: null, status: 'starting', restarts: 0, lastError: null, startedAt: null },
      gateway: {
        name: 'gateway',
        pid: null,
        status: 'starting',
        restarts: 0,
        lastError: null,
        startedAt: null,
        port: gatewayPort,
      },
      mail: {
        name: 'mail',
        pid: null,
        status: mailEnabled ? 'starting' : 'stopped',
        restarts: 0,
        lastError: null,
        startedAt: null,
        port: mailPort,
      },
    },
  };
  writeRuntimeMetadata(meta, paths.root);

  const sharedEnv: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: 'production',
    CONNECT_HOME: paths.root,
    CONNECT_DATA_DIR: paths.root,
    HOSTQUBIX_DATA_DIR: paths.root,
    HOSTQUBIX_HOST: host,
    HOSTQUBIX_WEB_PORT: String(webPort),
    HOSTQUBIX_GATEWAY_PORT: String(gatewayPort),
    CONNECT_MAIL_PORT: String(mailPort),
  };

  const children = new Map<'web' | 'worker' | 'gateway' | 'mail', ChildProcess>();
  const crashTimestamps: Record<'web' | 'worker' | 'gateway' | 'mail', number[]> = {
    web: [],
    worker: [],
    gateway: [],
    mail: [],
  };
  let stopping = false;

  const persist = () => {
    meta.lastHeartbeatAt = new Date().toISOString();
    writeRuntimeMetadata(meta, paths.root);
  };

  const spawnComponent = (name: 'web' | 'worker' | 'gateway' | 'mail') => {
    if (stopping) return;

    const logFile = path.join(paths.logsDir, `${name}.log`);
    const logFd = fs.openSync(logFile, 'a', 0o600);

    const cmd = process.execPath;
    let args: string[] = [];

    if (name === 'web') {
      const nextBin = path.join(packageRoot, 'node_modules', 'next', 'dist', 'bin', 'next');
      if (!fs.existsSync(nextBin)) {
        meta.components.web.status = 'crashed';
        meta.components.web.lastError = `Next.js binary not found at ${nextBin}`;
        persist();
        fs.closeSync(logFd);
        return;
      }
      args = [nextBin, 'start', '-H', host, '-p', String(webPort)];
    } else if (name === 'worker') {
      const workerBundle = path.join(packageRoot, 'dist', 'processes', 'worker.js');
      if (!fs.existsSync(workerBundle)) {
        meta.components.worker.status = 'crashed';
        meta.components.worker.lastError = `Worker bundle not found at ${workerBundle}`;
        persist();
        fs.closeSync(logFd);
        return;
      }
      args = [workerBundle];
    } else if (name === 'mail') {
      const mailBundle = path.join(packageRoot, 'dist', 'processes', 'mail.js');
      if (!fs.existsSync(mailBundle)) {
        meta.components.mail.status = 'stopped';
        meta.components.mail.lastError = `Mail bundle not found at ${mailBundle}`;
        persist();
        fs.closeSync(logFd);
        return;
      }
      args = [mailBundle];
    } else {
      const gatewayBundle = path.join(packageRoot, 'dist', 'processes', 'gateway.js');
      if (!fs.existsSync(gatewayBundle)) {
        meta.components.gateway.status = 'crashed';
        meta.components.gateway.lastError = `Gateway bundle not found at ${gatewayBundle}`;
        persist();
        fs.closeSync(logFd);
        return;
      }
      args = [gatewayBundle];
    }

    let child: ChildProcess;
    try {
      child = spawn(cmd, args, {
        cwd: packageRoot,
        env: sharedEnv,
        shell: false,
        stdio: ['ignore', logFd, logFd],
      });
    } finally {
      try {
        fs.closeSync(logFd);
      } catch {
        // ignore
      }
    }

    children.set(name, child);
    meta.components[name].pid = child.pid ?? null;
    meta.components[name].status = 'running';
    meta.components[name].startedAt = new Date().toISOString();
    meta.components[name].lastError = null;
    persist();

    child.once('exit', (code, signal) => {
      children.delete(name);
      meta.components[name].pid = null;
      if (stopping || (name === 'mail' && code === 0)) {
        meta.components[name].status = 'stopped';
        persist();
        return;
      }

      const ts = Date.now();
      crashTimestamps[name] = crashTimestamps[name].filter((t) => ts - t < crashWindowMs);
      crashTimestamps[name].push(ts);

      if (crashTimestamps[name].length > maxRestartsInWindow) {
        meta.components[name].status = 'crashed';
        meta.components[name].lastError = `Crash loop detected (${crashTimestamps[name].length} exits within ${crashWindowMs / 1000}s; last exit=${code ?? signal})`;
        meta.status = 'degraded';
        persist();
        return;
      }

      meta.components[name].status = 'restarting';
      meta.components[name].restarts += 1;
      meta.components[name].lastError = `Exited unexpectedly (code=${code ?? 'null'}, signal=${signal ?? 'none'})`;
      persist();

      const delay = calculateBackoffMs(crashTimestamps[name].length - 1);
      setTimeout(() => spawnComponent(name), delay).unref();
    });
  };

  const heartbeatTimer = setInterval(persist, 5000);
  heartbeatTimer.unref();

  spawnComponent('gateway');
  spawnComponent('worker');
  if (mailEnabled) spawnComponent('mail');
  spawnComponent('web');

  console.log(`[connect-supervisor] Running (PID ${process.pid})`);
  console.log(`[connect-supervisor] Dashboard: http://${host}:${webPort}`);
  console.log(`[connect-supervisor] Gateway:   http://${host}:${gatewayPort}`);
  console.log(`[connect-supervisor] Mail SMTP: ${mailEnabled ? `${host}:${mailPort}` : 'disabled'}`);

  await new Promise<void>((resolve) => {
    const shutdown = (signal: string) => {
      if (stopping) return;
      stopping = true;
      meta.status = 'stopping';
      persist();
      clearInterval(heartbeatTimer);
      console.log(`[connect-supervisor] Received ${signal}; draining components...`);

      for (const child of children.values()) {
        if (child.pid && isPidAlive(child.pid)) {
          terminatePidGracefully(child.pid, false);
        }
      }

      setTimeout(() => {
        for (const child of children.values()) {
          if (child.pid && isPidAlive(child.pid)) {
            terminatePidGracefully(child.pid, true);
          }
        }
        meta.status = 'stopped';
        meta.components.web.status = 'stopped';
        meta.components.worker.status = 'stopped';
        meta.components.gateway.status = 'stopped';
        meta.components.mail.status = 'stopped';
        persist();
        releaseRuntimeLock(paths.root);
        resolve();
      }, 2500);
    };

    process.once('SIGTERM', () => shutdown('SIGTERM'));
    process.once('SIGINT', () => shutdown('SIGINT'));
  });
}

export async function stopRunningSupervisor(options: {
  dataDir?: string;
  timeoutMs?: number;
  force?: boolean;
} = {}): Promise<{ stopped: boolean; message: string }> {
  const { running, meta } = isRuntimeRunning(options.dataDir);
  if (!running || !meta) {
    releaseRuntimeLock(options.dataDir);
    return { stopped: true, message: 'Connect runtime supervisor is not running.' };
  }

  terminatePidGracefully(meta.supervisorPid, Boolean(options.force));

  const deadline = Date.now() + (options.timeoutMs ?? 15_000);
  while (Date.now() < deadline) {
    if (!isPidAlive(meta.supervisorPid)) {
      releaseRuntimeLock(options.dataDir);
      return { stopped: true, message: `Stopped Connect runtime supervisor (PID ${meta.supervisorPid}).` };
    }
    await new Promise((r) => setTimeout(r, 200));
  }

  if (options.force) {
    terminatePidGracefully(meta.supervisorPid, true);
    releaseRuntimeLock(options.dataDir);
    return { stopped: true, message: `Force-terminated Connect runtime supervisor (PID ${meta.supervisorPid}).` };
  }

  return {
    stopped: false,
    message: `Timed out waiting for supervisor (PID ${meta.supervisorPid}) to exit. Retry with --force.`,
  };
}
