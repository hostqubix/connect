import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { eq } from 'drizzle-orm';
import { ensureDatabaseReady } from '@/server/database/migrate';
import { APP_VERSION } from '@/config/constants';
import {
  cloudflaredInstallations,
  cloudflaredServices,
  quickTunnels,
  tunnelTokens,
} from '@/server/database/schema';
import { decryptSecret } from '@/server/encryption/service';
import { logConnector, logInstallation } from '@/server/logging/logger';
import { isPidAlive, resolveExecutablePath, terminatePidGracefully } from '@/server/platforms';
import { ensureAppDirectories, getAppPaths, writeProtectedFile } from '@/server/storage/paths';

export interface CloudflaredStatus {
  installed: boolean;
  executablePath: string | null;
  version: string | null;
  installMethod: string;
  isManaged: boolean;
  arch: string;
  platform: NodeJS.Platform;
}

const KNOWN_CLOUDFLARED_PATHS: Record<string, string[]> = {
  darwin: [
    '/opt/homebrew/bin/cloudflared',
    '/usr/local/bin/cloudflared',
  ],
  linux: [
    '/usr/local/bin/cloudflared',
    '/usr/bin/cloudflared',
    '/bin/cloudflared',
  ],
  win32: [
    'C:\\Program Files\\cloudflared\\cloudflared.exe',
    'C:\\Program Files (x86)\\cloudflared\\cloudflared.exe',
  ],
};

function readVersionFromBinary(execPath: string): string | null {
  try {
    const res = spawnSync(execPath, ['--version'], {
      encoding: 'utf8',
      timeout: 5000,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const combined = `${res.stdout || ''}\n${res.stderr || ''}`;
    const match = combined.match(/cloudflared version\s+([0-9]+\.[0-9]+\.[0-9]+)/i);
    return match?.[1] ?? (res.status === 0 ? combined.trim().slice(0, 64) : null);
  } catch {
    return null;
  }
}

export function detectCloudflared(customExecutablePath?: string): CloudflaredStatus {
  const paths = getAppPaths();
  const managedBin = path.join(
    paths.binDir,
    process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared',
  );

  const candidates: Array<{ p: string; managed: boolean; method: string }> = [];
  if (customExecutablePath) {
    candidates.push({ p: customExecutablePath, managed: false, method: 'custom' });
  }
  candidates.push({ p: managedBin, managed: true, method: 'binary' });

  const fromPath = resolveExecutablePath('cloudflared');
  if (fromPath) {
    const method =
      fromPath.includes('/homebrew/') || fromPath.includes('/Cellar/')
        ? 'homebrew'
        : fromPath.toLowerCase().includes('winget')
          ? 'winget'
          : 'system';
    candidates.push({ p: fromPath, managed: false, method });
  }

  for (const fallback of KNOWN_CLOUDFLARED_PATHS[process.platform] ?? []) {
    candidates.push({
      p: fallback,
      managed: false,
      method: fallback.includes('/homebrew/') ? 'homebrew' : 'system',
    });
  }

  for (const c of candidates) {
    if (!fs.existsSync(c.p)) continue;
    const version = readVersionFromBinary(c.p);
    if (version) {
      const { db } = ensureDatabaseReady();
      db.insert(cloudflaredInstallations)
        .values({
          id: 'cloudflared_active',
          platform: process.platform,
          arch: process.arch,
          executablePath: c.p,
          version,
          installMethod: c.method,
          isManaged: c.managed,
          isActive: true,
          verifiedAt: new Date().toISOString(),
        })
        .onConflictDoUpdate({
          target: cloudflaredInstallations.id,
          set: {
            executablePath: c.p,
            version,
            installMethod: c.method,
            isManaged: c.managed,
            verifiedAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
        })
        .run();

      return {
        installed: true,
        executablePath: c.p,
        version,
        installMethod: c.method,
        isManaged: c.managed,
        arch: process.arch,
        platform: process.platform,
      };
    }
  }

  return {
    installed: false,
    executablePath: null,
    version: null,
    installMethod: 'none',
    isManaged: false,
    arch: process.arch,
    platform: process.platform,
  };
}

export async function fetchLatestCloudflaredRelease(): Promise<{
  version: string;
  assetUrl: string | null;
  htmlUrl: string;
}> {
  const res = await fetch(
    'https://api.github.com/repos/cloudflare/cloudflared/releases/latest',
    {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': `HostQubix-Connect/${APP_VERSION}` },
      signal: AbortSignal.timeout(10000),
    },
  );
  if (!res.ok) {
    throw new Error(`Failed to fetch latest cloudflared release (HTTP ${res.status}).`);
  }
  const data = (await res.json()) as {
    tag_name: string;
    html_url: string;
    assets: Array<{ name: string; browser_download_url: string }>;
  };

  const assetName = getExpectedAssetName(process.platform, process.arch);
  const asset = data.assets?.find((a) => a.name === assetName);
  return {
    version: data.tag_name,
    assetUrl: asset?.browser_download_url ?? null,
    htmlUrl: data.html_url,
  };
}

export function getExpectedAssetName(platform: NodeJS.Platform, arch: string): string | null {
  if (platform === 'darwin') {
    return arch === 'arm64' ? 'cloudflared-darwin-arm64.tgz' : 'cloudflared-darwin-amd64.tgz';
  }
  if (platform === 'linux') {
    if (arch === 'arm64') return 'cloudflared-linux-arm64';
    if (arch === 'x64') return 'cloudflared-linux-amd64';
  }
  if (platform === 'win32') {
    if (arch === 'x64') return 'cloudflared-windows-amd64.exe';
    if (arch === 'arm64') return 'cloudflared-windows-arm64.exe';
  }
  return null;
}

export async function installOfficialCloudflaredBinary(): Promise<CloudflaredStatus> {
  logInstallation({
    action: 'install',
    status: 'started',
    message: `Starting official cloudflared binary install for ${process.platform}/${process.arch}`,
  });

  try {
    const release = await fetchLatestCloudflaredRelease();
    if (!release.assetUrl) {
      throw new Error(
        `No official binary asset available for ${process.platform}/${process.arch}. Please install manually from ${release.htmlUrl}`,
      );
    }

    const paths = ensureAppDirectories();
    const downloadPath = path.join(paths.downloadsDir, path.basename(release.assetUrl));
    const res = await fetch(release.assetUrl, { signal: AbortSignal.timeout(120_000) });
    if (!res.ok) {
      throw new Error(`Download failed with HTTP ${res.status}`);
    }
    const buffer = Buffer.from(await res.arrayBuffer());
    const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
    fs.writeFileSync(downloadPath, buffer, { mode: 0o600 });

    const targetBin = path.join(
      paths.binDir,
      process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared',
    );

    if (downloadPath.endsWith('.tgz')) {
      const tarRes = spawnSync('tar', ['-xzf', downloadPath, '-C', paths.binDir], {
        encoding: 'utf8',
        timeout: 30000,
      });
      if (tarRes.status !== 0) {
        throw new Error(`Failed to extract cloudflared archive: ${tarRes.stderr}`);
      }
    } else {
      fs.copyFileSync(downloadPath, targetBin);
    }

    if (process.platform !== 'win32') {
      fs.chmodSync(targetBin, 0o755);
    }

    const verified = detectCloudflared(targetBin);
    if (!verified.installed) {
      throw new Error('Installed cloudflared binary failed verification.');
    }

    logInstallation({
      action: 'install',
      status: 'success',
      message: `Installed cloudflared ${verified.version} at ${verified.executablePath}`,
      details: { version: release.version, sha256 },
    });

    return verified;
  } catch (err) {
    logInstallation({
      action: 'install',
      status: 'failed',
      message: (err as Error).message,
    });
    throw err;
  }
}

export function startQuickTunnel(quickTunnelId: string): { pid: number } {
  const { db } = ensureDatabaseReady();
  const qt = db.select().from(quickTunnels).where(eq(quickTunnels.id, quickTunnelId)).get();
  if (!qt) throw new Error('Quick Tunnel record not found.');

  const cf = detectCloudflared();
  if (!cf.installed || !cf.executablePath) {
    throw new Error('cloudflared is not installed. Install it from Infrastructure → cloudflared.');
  }

  if (qt.pid && isPidAlive(qt.pid)) {
    return { pid: qt.pid };
  }

  const paths = ensureAppDirectories();
  const logFile = path.join(paths.logsDir, `quick-${qt.id}.log`);
  const args = ['tunnel', '--no-autoupdate', '--url', qt.targetUrl];

  const child = spawn(cf.executablePath, args, {
    detached: true,
    shell: false,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  if (!child.pid) {
    throw new Error('Failed to spawn cloudflared Quick Tunnel process.');
  }

  const startedAt = new Date().toISOString();
  db.update(quickTunnels)
    .set({
      pid: child.pid,
      status: 'starting',
      publicUrl: null,
      lastError: null,
      startedAt,
      updatedAt: startedAt,
    })
    .where(eq(quickTunnels.id, qt.id))
    .run();

  let tail = '';
  const handleOutput = (chunk: Buffer) => {
    const text = chunk.toString('utf8');
    tail = `${tail}${text}`.slice(-12000);
    try {
      fs.appendFileSync(logFile, text);
    } catch {
      // non-fatal
    }

    const urlMatch = text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
    if (urlMatch?.[0]) {
      db.update(quickTunnels)
        .set({
          publicUrl: urlMatch[0],
          status: 'running',
          logsTail: tail,
          updatedAt: new Date().toISOString(),
        })
        .where(eq(quickTunnels.id, qt.id))
        .run();
    } else {
      db.update(quickTunnels)
        .set({ logsTail: tail, updatedAt: new Date().toISOString() })
        .where(eq(quickTunnels.id, qt.id))
        .run();
    }
  };

  child.stdout?.on('data', handleOutput);
  child.stderr?.on('data', handleOutput);
  child.on('exit', (code) => {
    db.update(quickTunnels)
      .set({
        status: code === 0 || code === null ? 'stopped' : 'failed',
        pid: null,
        stoppedAt: new Date().toISOString(),
        lastError: code && code !== 0 ? `cloudflared exited with code ${code}` : null,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(quickTunnels.id, qt.id))
      .run();
  });

  child.unref();
  return { pid: child.pid };
}

export function stopQuickTunnel(quickTunnelId: string): void {
  const { db } = ensureDatabaseReady();
  const qt = db.select().from(quickTunnels).where(eq(quickTunnels.id, quickTunnelId)).get();
  if (!qt) throw new Error('Quick Tunnel record not found.');
  if (qt.pid && isPidAlive(qt.pid)) {
    terminatePidGracefully(qt.pid, false);
  }
  db.update(quickTunnels)
    .set({
      status: 'stopped',
      pid: null,
      stoppedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    })
    .where(eq(quickTunnels.id, qt.id))
    .run();
}

function sanitizeConnectorKey(connectorKey: string): string {
  return connectorKey.replace(/[^a-zA-Z0-9_-]/g, '_');
}

/**
 * Discovers live OS PIDs running cloudflared specifically with this connector's
 * protected token file. Never matches unrelated cloudflared processes.
 */
export function findRunningConnectorPids(connectorKey: string): number[] {
  const safeKey = sanitizeConnectorKey(connectorKey);
  const tokenMarker = `${safeKey}.token`;
  const pids = new Set<number>();

  try {
    if (process.platform === 'win32') {
      const res = spawnSync(
        'powershell',
        [
          '-NoProfile',
          '-Command',
          `Get-CimInstance Win32_Process -Filter "Name='cloudflared.exe'" | Where-Object { $_.CommandLine -like '*${tokenMarker}*' } | Select-Object -ExpandProperty ProcessId`,
        ],
        { encoding: 'utf8', timeout: 4000, stdio: ['ignore', 'pipe', 'ignore'] },
      );
      if (res.status === 0 && res.stdout) {
        for (const line of res.stdout.split(/\r?\n/)) {
          const n = Number(line.trim());
          if (Number.isInteger(n) && n > 0 && n !== process.pid) pids.add(n);
        }
      }
    } else {
      const res = spawnSync('ps', ['-eo', 'pid=,args='], {
        encoding: 'utf8',
        timeout: 4000,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      if (res.status === 0 && res.stdout) {
        for (const line of res.stdout.split(/\r?\n/)) {
          const trimmed = line.trim();
          const spIdx = trimmed.search(/\s/);
          if (spIdx <= 0) continue;
          const pid = Number(trimmed.slice(0, spIdx));
          const args = trimmed.slice(spIdx + 1);
          if (
            Number.isInteger(pid) &&
            pid > 0 &&
            pid !== process.pid &&
            /\bcloudflared(\s|$)/.test(args) &&
            args.includes('--token-file') &&
            args.includes(tokenMarker)
          ) {
            pids.add(pid);
          }
        }
      }
    }
  } catch {
    // non-fatal best-effort orphan detection
  }

  return Array.from(pids);
}

export function getConnectorLogPath(connectorKey: string): string {
  const paths = ensureAppDirectories();
  return path.join(paths.logsDir, `connector-${sanitizeConnectorKey(connectorKey)}.log`);
}

export function getConnectorLogTail(connectorKey: string, maxBytes = 4096): string | null {
  try {
    const logFile = getConnectorLogPath(connectorKey);
    if (!fs.existsSync(logFile)) return null;
    const stat = fs.statSync(logFile);
    if (stat.size === 0) return null;
    const readSize = Math.min(stat.size, maxBytes);
    const fd = fs.openSync(logFile, 'r');
    try {
      const buf = Buffer.alloc(readSize);
      fs.readSync(fd, buf, 0, readSize, stat.size - readSize);
      return buf.toString('utf8').trim() || null;
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return null;
  }
}

function extractLastErrorFromLog(tail: string | null): string | null {
  if (!tail) return null;
  const lines = tail
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!;
    if (/\b(ERR|FATAL|error|failed|unauthorized|invalid)\b/i.test(line)) {
      return line.slice(0, 320);
    }
  }
  return null;
}

export function removeManagedConnectorTokenFile(connectorKey: string): void {
  try {
    const paths = getAppPaths();
    const tokenFilePath = path.join(paths.connectorsDir, `${sanitizeConnectorKey(connectorKey)}.token`);
    if (fs.existsSync(tokenFilePath)) {
      fs.rmSync(tokenFilePath, { force: true });
    }
  } catch {
    // non-fatal cleanup
  }
}

function waitForPidExit(pid: number, timeoutMs = 2000): boolean {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!isPidAlive(pid)) return true;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
  }
  return !isPidAlive(pid);
}

/**
 * Starts a managed cloudflared connector using a protected token file (0600),
 * avoiding leaking connector tokens on the command line.
 *
 * stdout/stderr are redirected directly to a persistent log file descriptor so
 * the detached connector survives connect-web restarts/HMR without SIGPIPE.
 */
export function startManagedConnector(connectorServiceId: string): { pid: number; logFilePath: string } {
  const { db } = ensureDatabaseReady();
  const svc = db
    .select()
    .from(cloudflaredServices)
    .where(eq(cloudflaredServices.id, connectorServiceId))
    .get();
  if (!svc) throw new Error('Connector service record not found.');

  if (svc.pid && isPidAlive(svc.pid)) {
    return { pid: svc.pid, logFilePath: getConnectorLogPath(svc.connectorKey) };
  }

  const cf = detectCloudflared(svc.executablePath ?? undefined);
  if (!cf.installed || !cf.executablePath) {
    const msg = 'cloudflared is not installed. Install it from Infrastructure → cloudflared.';
    db.update(cloudflaredServices)
      .set({ status: 'stopped', pid: null, lastError: msg, updatedAt: new Date().toISOString() })
      .where(eq(cloudflaredServices.id, svc.id))
      .run();
    throw new Error(msg);
  }

  const tokenRow = db
    .select()
    .from(tunnelTokens)
    .where(eq(tunnelTokens.tunnelId, svc.tunnelId))
    .get();
  if (!tokenRow) {
    const msg = 'Tunnel connector token is not stored locally. Retrieve or rotate the token first.';
    db.update(cloudflaredServices)
      .set({ status: 'stopped', pid: null, lastError: msg, updatedAt: new Date().toISOString() })
      .where(eq(cloudflaredServices.id, svc.id))
      .run();
    throw new Error(msg);
  }

  const tokenPlain = decryptSecret(tokenRow.encryptedToken, {
    aad: `tunnel_tokens:${svc.tunnelId}`,
  }).trim();
  if (!tokenPlain) {
    throw new Error('Decrypted tunnel connector token is empty.');
  }

  const paths = ensureAppDirectories();
  const tokenFilePath = path.join(paths.connectorsDir, `${sanitizeConnectorKey(svc.connectorKey)}.token`);
  writeProtectedFile(tokenFilePath, tokenPlain);

  const logFilePath = getConnectorLogPath(svc.connectorKey);
  const startBanner = `\n--- [${new Date().toISOString()}] Starting connector ${svc.connectorKey} ---\n`;
  try {
    fs.appendFileSync(logFilePath, startBanner, { mode: 0o600 });
  } catch {
    // non-fatal
  }

  const logFd = fs.openSync(logFilePath, 'a', 0o600);
  let child: ReturnType<typeof spawn>;
  try {
    child = spawn(
      cf.executablePath,
      ['tunnel', '--no-autoupdate', 'run', '--token-file', tokenFilePath],
      {
        detached: true,
        shell: false,
        stdio: ['ignore', logFd, logFd],
      },
    );
  } finally {
    try {
      fs.closeSync(logFd);
    } catch {
      // ignore
    }
  }

  if (!child.pid) {
    const msg = 'Failed to spawn cloudflared connector process.';
    db.update(cloudflaredServices)
      .set({ status: 'crashed', pid: null, lastError: msg, updatedAt: new Date().toISOString() })
      .where(eq(cloudflaredServices.id, svc.id))
      .run();
    throw new Error(msg);
  }

  const now = new Date().toISOString();
  db.update(cloudflaredServices)
    .set({
      pid: child.pid,
      status: 'running',
      tokenFilePath,
      executablePath: cf.executablePath,
      version: cf.version,
      uptimeStartedAt: now,
      lastError: null,
      updatedAt: now,
    })
    .where(eq(cloudflaredServices.id, svc.id))
    .run();

  logConnector({
    connectorServiceId: svc.id,
    tunnelId: svc.tunnelId,
    stream: 'system',
    level: 'info',
    message: `Started managed connector ${svc.connectorKey} (PID ${child.pid})`,
  });

  child.once('error', (err) => {
    db.update(cloudflaredServices)
      .set({
        pid: null,
        status: 'crashed',
        lastError: err.message.slice(0, 320),
        updatedAt: new Date().toISOString(),
      })
      .where(eq(cloudflaredServices.id, svc.id))
      .run();
    logConnector({
      connectorServiceId: svc.id,
      tunnelId: svc.tunnelId,
      stream: 'system',
      level: 'error',
      message: `Connector ${svc.connectorKey} spawn error: ${err.message}`,
    });
  });

  child.once('exit', (code, signal) => {
    const tail = getConnectorLogTail(svc.connectorKey);
    const errDetail = code && code !== 0 ? extractLastErrorFromLog(tail) || `Exited with status ${code}` : null;
    db.update(cloudflaredServices)
      .set({
        pid: null,
        status: code === 0 || (code === null && signal === 'SIGTERM') ? 'stopped' : 'crashed',
        lastError: errDetail,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(cloudflaredServices.id, svc.id))
      .run();
    logConnector({
      connectorServiceId: svc.id,
      tunnelId: svc.tunnelId,
      stream: 'system',
      level: code === 0 || signal === 'SIGTERM' ? 'info' : 'error',
      message: `Connector ${svc.connectorKey} exited with code ${code ?? signal ?? 'unknown'}${errDetail ? `: ${errDetail}` : ''}`,
    });
  });

  child.unref();
  return { pid: child.pid, logFilePath };
}

export function stopManagedConnector(connectorServiceId: string): void {
  const { db } = ensureDatabaseReady();
  const svc = db
    .select()
    .from(cloudflaredServices)
    .where(eq(cloudflaredServices.id, connectorServiceId))
    .get();
  if (!svc) throw new Error('Connector service record not found.');
  const pidsToStop = new Set<number>();
  if (svc.pid && isPidAlive(svc.pid)) {
    pidsToStop.add(svc.pid);
  }
  for (const orphanPid of findRunningConnectorPids(svc.connectorKey)) {
    pidsToStop.add(orphanPid);
  }
  for (const pid of pidsToStop) {
    terminatePidGracefully(pid, false);
    if (!waitForPidExit(pid, 2000)) {
      terminatePidGracefully(pid, true);
      waitForPidExit(pid, 1000);
    }
  }
  db.update(cloudflaredServices)
    .set({
      pid: null,
      status: 'stopped',
      updatedAt: new Date().toISOString(),
    })
    .where(eq(cloudflaredServices.id, svc.id))
    .run();
  logConnector({
    connectorServiceId: svc.id,
    tunnelId: svc.tunnelId,
    stream: 'system',
    message: `Stopped managed connector ${svc.connectorKey}`,
  });
}

export function reconcileConnectorStates(): number {
  const { db } = ensureDatabaseReady();
  const services = db.select().from(cloudflaredServices).all();
  let updated = 0;
  for (const svc of services) {
    const storedAlive = Boolean(svc.pid && isPidAlive(svc.pid));
    if (storedAlive) continue;

    // Re-attach orphaned live cloudflared connector matching this exact token file
    const orphanPids = findRunningConnectorPids(svc.connectorKey);
    if (orphanPids.length > 0) {
      db.update(cloudflaredServices)
        .set({
          status: 'running',
          pid: orphanPids[0]!,
          lastError: null,
          updatedAt: new Date().toISOString(),
        })
        .where(eq(cloudflaredServices.id, svc.id))
        .run();
      updated++;
      continue;
    }

    if (svc.status === 'running') {
      const tail = getConnectorLogTail(svc.connectorKey);
      const errDetail = extractLastErrorFromLog(tail);
      db.update(cloudflaredServices)
        .set({
          status: errDetail ? 'crashed' : 'stopped',
          pid: null,
          ...(errDetail ? { lastError: errDetail } : {}),
          updatedAt: new Date().toISOString(),
        })
        .where(eq(cloudflaredServices.id, svc.id))
        .run();
      updated++;
    }
  }
  const quicks = db.select().from(quickTunnels).all();
  for (const qt of quicks) {
    if ((qt.status === 'running' || qt.status === 'starting') && (!qt.pid || !isPidAlive(qt.pid))) {
      db.update(quickTunnels)
        .set({ status: 'stopped', pid: null, updatedAt: new Date().toISOString() })
        .where(eq(quickTunnels.id, qt.id))
        .run();
      updated++;
    }
  }
  return updated;
}
