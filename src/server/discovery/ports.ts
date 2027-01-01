import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { ensureDatabaseReady } from '@/server/database/migrate';
import { discoveredLocalServices } from '@/server/database/schema';

export interface DiscoveredService {
  port: number;
  protocol: string;
  listenAddress: string;
  pid: number | null;
  processName: string | null;
  detectedServiceType: string;
  httpAvailable: boolean;
  httpsAvailable: boolean;
}

function guessServiceType(port: number, processName: string | null): string {
  const proc = (processName || '').toLowerCase();
  if (port === 5432 || proc.includes('postgres')) return 'PostgreSQL';
  if (port === 3306 || proc.includes('mysql') || proc.includes('maria')) return 'MySQL';
  if (port === 6379 || proc.includes('redis')) return 'Redis';
  if (port === 27017 || proc.includes('mongo')) return 'MongoDB';
  if (port === 5173) return 'Vite';
  if (port === 3000 || port === 3001) return 'Node.js / Web';
  if (port === 8000 || port === 8080) return 'HTTP App Server';
  if (proc.includes('cloudflared')) return 'cloudflared';
  if (proc.includes('php')) return 'PHP';
  if (proc.includes('python')) return 'Python';
  if (proc.includes('node')) return 'Node.js';
  if (proc.includes('nginx')) return 'nginx';
  return 'TCP Service';
}

function parseLsofOutput(output: string): DiscoveredService[] {
  const seen = new Set<string>();
  const results: DiscoveredService[] = [];
  const lines = output.split(/\r?\n/).slice(1);

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    // Example: node 12345 user 22u IPv4 0x... 0t0 TCP 127.0.0.1:3000 (LISTEN)
    const parts = trimmed.split(/\s+/);
    const processName = parts[0] || null;
    const pidNum = Number(parts[1]);
    const pid = Number.isFinite(pidNum) && pidNum > 0 ? pidNum : null;
    const addrToken = parts[8] || '';
    const match = addrToken.match(/^(.*):(\d+)$/);
    if (!match) continue;
    const listenAddress = (match[1] || '*').replace(/^\[|\]$/g, '');
    const port = Number(match[2]);
    if (!Number.isFinite(port) || port <= 0 || port > 65535) continue;

    const key = `${listenAddress}:${port}:tcp`;
    if (seen.has(key)) continue;
    seen.add(key);

    results.push({
      port,
      protocol: 'tcp',
      listenAddress,
      pid,
      processName,
      detectedServiceType: guessServiceType(port, processName),
      httpAvailable: false,
      httpsAvailable: false,
    });
  }
  return results;
}

function parseLinuxSsOutput(output: string): DiscoveredService[] {
  const seen = new Set<string>();
  const results: DiscoveredService[] = [];
  const lines = output.split(/\r?\n/).slice(1);

  for (const line of lines) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 4) continue;
    const localAddr = parts[3] || '';
    const match = localAddr.match(/^(.*):(\d+)$/);
    if (!match) continue;
    const listenAddress = (match[1] || '*').replace(/^\[|\]$/g, '');
    const port = Number(match[2]);
    if (!Number.isFinite(port) || port <= 0) continue;

    const key = `${listenAddress}:${port}:tcp`;
    if (seen.has(key)) continue;
    seen.add(key);

    const pidMatch = line.match(/pid=(\d+)/);
    const nameMatch = line.match(/\("([^"]+)"/);
    const pid = pidMatch?.[1] ? Number(pidMatch[1]) : null;
    const processName = nameMatch?.[1] ?? null;

    results.push({
      port,
      protocol: 'tcp',
      listenAddress,
      pid,
      processName,
      detectedServiceType: guessServiceType(port, processName),
      httpAvailable: false,
      httpsAvailable: false,
    });
  }
  return results;
}

function parseWindowsNetstatOutput(output: string): DiscoveredService[] {
  const seen = new Set<string>();
  const results: DiscoveredService[] = [];
  const lines = output.split(/\r?\n/);

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('TCP') || !trimmed.includes('LISTENING')) continue;
    const parts = trimmed.split(/\s+/);
    const localAddr = parts[1] || '';
    const pidNum = Number(parts[4]);
    const match = localAddr.match(/^(.*):(\d+)$/);
    if (!match) continue;
    const listenAddress = (match[1] || '*').replace(/^\[|\]$/g, '');
    const port = Number(match[2]);
    if (!Number.isFinite(port) || port <= 0) continue;

    const key = `${listenAddress}:${port}:tcp`;
    if (seen.has(key)) continue;
    seen.add(key);

    results.push({
      port,
      protocol: 'tcp',
      listenAddress,
      pid: Number.isFinite(pidNum) ? pidNum : null,
      processName: null,
      detectedServiceType: guessServiceType(port, null),
      httpAvailable: false,
      httpsAvailable: false,
    });
  }
  return results;
}

async function probeHttp(url: string, timeoutMs = 600): Promise<boolean> {
  try {
    await fetch(url, {
      method: 'HEAD',
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    });
    return true;
  } catch {
    return false;
  }
}

export async function discoverListeningServices(options: { probe?: boolean; maxProbes?: number } = {}): Promise<DiscoveredService[]> {
  let services: DiscoveredService[] = [];

  if (process.platform === 'darwin') {
    const res = spawnSync('lsof', ['-iTCP', '-sTCP:LISTEN', '-P', '-n'], {
      encoding: 'utf8',
      timeout: 5000,
    });
    if (res.status === 0 && res.stdout) {
      services = parseLsofOutput(res.stdout);
    }
  } else if (process.platform === 'linux') {
    const res = spawnSync('ss', ['-tlnp'], { encoding: 'utf8', timeout: 5000 });
    if (res.status === 0 && res.stdout) {
      services = parseLinuxSsOutput(res.stdout);
    }
  } else if (process.platform === 'win32') {
    const res = spawnSync('netstat', ['-ano', '-p', 'TCP'], { encoding: 'utf8', timeout: 5000 });
    if (res.status === 0 && res.stdout) {
      services = parseWindowsNetstatOutput(res.stdout);
    }
  }

  services.sort((a, b) => a.port - b.port);

  if (options.probe) {
    const maxProbes = Math.min(options.maxProbes ?? 20, services.length);
    const probeTargets = services.slice(0, maxProbes);
    await Promise.all(
      probeTargets.map(async (svc) => {
        const host =
          svc.listenAddress === '*' || svc.listenAddress === '0.0.0.0' || svc.listenAddress === '::'
            ? '127.0.0.1'
            : svc.listenAddress;
        svc.httpAvailable = await probeHttp(`http://${host}:${svc.port}/`);
      }),
    );
  }

  // Persist snapshot
  const { db } = ensureDatabaseReady();
  const now = new Date().toISOString();
  db.delete(discoveredLocalServices).run();
  for (const svc of services) {
    db.insert(discoveredLocalServices)
      .values({
        id: crypto.randomUUID(),
        port: svc.port,
        protocol: svc.protocol,
        listenAddress: svc.listenAddress,
        pid: svc.pid,
        processName: svc.processName,
        detectedServiceType: svc.detectedServiceType,
        httpAvailable: svc.httpAvailable,
        httpsAvailable: svc.httpsAvailable,
        lastSeenAt: now,
      })
      .onConflictDoNothing()
      .run();
  }

  return services;
}
