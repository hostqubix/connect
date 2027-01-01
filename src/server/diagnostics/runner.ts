import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import tls from 'node:tls';
import { DEFAULT_GATEWAY_PORT, DEFAULT_HOST } from '@/config/constants';
import { detectCloudflared } from '@/server/cloudflared/manager';
import { ensureDatabaseReady } from '@/server/database/migrate';
import { networkDiagnostics } from '@/server/database/schema';
import { detectPlatformCapabilities } from '@/server/platforms';
import { getAppPaths } from '@/server/storage/paths';

export interface DiagnosticResult {
  id: string;
  checkType: string;
  target: string | null;
  status: 'pass' | 'warn' | 'fail';
  durationMs: number;
  summary: string;
  details: Record<string, unknown>;
  remediation: string | null;
}

function persistResult(result: Omit<DiagnosticResult, 'id'>, runBy?: string | null): DiagnosticResult {
  const { db } = ensureDatabaseReady();
  const id = crypto.randomUUID();
  db.insert(networkDiagnostics)
    .values({
      id,
      checkType: result.checkType,
      target: result.target,
      status: result.status,
      durationMs: result.durationMs,
      summary: result.summary,
      detailsJson: JSON.stringify(result.details),
      remediation: result.remediation,
      runBy: runBy ?? null,
    })
    .run();
  return { id, ...result };
}

async function checkTcp(host: string, port: number, timeoutMs = 2500): Promise<boolean> {
  return new Promise((resolve) => {
    const s = net.createConnection({ host, port });
    let done = false;
    const finish = (ok: boolean) => {
      if (done) return;
      done = true;
      s.destroy();
      resolve(ok);
    };
    s.setTimeout(timeoutMs);
    s.on('connect', () => finish(true));
    s.on('error', () => finish(false));
    s.on('timeout', () => finish(false));
  });
}

export async function runDiagnosticSuite(options: {
  runBy?: string | null;
  targetHost?: string;
  targetPort?: number;
} = {}): Promise<DiagnosticResult[]> {
  const results: DiagnosticResult[] = [];
  const paths = getAppPaths();

  // 1. Platform & PM2
  {
    const t0 = Date.now();
    const caps = detectPlatformCapabilities(paths.root);
    results.push(
      persistResult(
        {
          checkType: 'pm2',
          target: caps.osName,
          status: caps.hasPm2Binary ? 'pass' : 'warn',
          durationMs: Date.now() - t0,
          summary: caps.hasPm2Binary
            ? `PM2 available on ${caps.osName} (${caps.arch}), service manager: ${caps.serviceManager}`
            : `PM2 binary not found on PATH; using local node_modules supervisor.`,
          details: {
            platform: caps.platform,
            arch: caps.arch,
            nodeVersion: caps.nodeVersion,
            serviceManager: caps.serviceManager,
            isElevated: caps.isElevated,
          },
          remediation: caps.hasPm2Binary ? null : 'Run pnpm install to ensure project-managed PM2 is installed.',
        },
        options.runBy,
      ),
    );
  }

  // 2. cloudflared
  {
    const t0 = Date.now();
    const cf = detectCloudflared();
    results.push(
      persistResult(
        {
          checkType: 'cloudflared',
          target: cf.executablePath,
          status: cf.installed ? 'pass' : 'warn',
          durationMs: Date.now() - t0,
          summary: cf.installed
            ? `cloudflared ${cf.version} detected (${cf.installMethod})`
            : 'cloudflared is not installed or not found on PATH',
          details: { ...cf },
          remediation: cf.installed ? null : 'Install cloudflared from Infrastructure → cloudflared.',
        },
        options.runBy,
      ),
    );
  }

  // 3. Gateway health
  {
    const t0 = Date.now();
    const gwHost = process.env.HOSTQUBIX_HOST || DEFAULT_HOST;
    const gwPort = Number(process.env.HOSTQUBIX_GATEWAY_PORT || DEFAULT_GATEWAY_PORT);
    const reachable = await checkTcp(gwHost, gwPort, 1500);
    results.push(
      persistResult(
        {
          checkType: 'gateway',
          target: `${gwHost}:${gwPort}`,
          status: reachable ? 'pass' : 'warn',
          durationMs: Date.now() - t0,
          summary: reachable
            ? `Gateway listener reachable at ${gwHost}:${gwPort}`
            : `Gateway listener is not currently running on ${gwHost}:${gwPort}`,
          details: { host: gwHost, port: gwPort, reachable },
          remediation: reachable ? null : 'Start hostqubix-gateway via pnpm start or pnpm dev:gateway.',
        },
        options.runBy,
      ),
    );
  }

  // 4. DNS Resolution
  {
    const t0 = Date.now();
    const host = options.targetHost || 'api.cloudflare.com';
    try {
      const records = await dns.lookup(host, { all: true });
      results.push(
        persistResult(
          {
            checkType: 'dns',
            target: host,
            status: 'pass',
            durationMs: Date.now() - t0,
            summary: `Resolved ${host} to ${records.map((r) => r.address).join(', ')}`,
            details: { records },
            remediation: null,
          },
          options.runBy,
        ),
      );
    } catch (err) {
      results.push(
        persistResult(
          {
            checkType: 'dns',
            target: host,
            status: 'fail',
            durationMs: Date.now() - t0,
            summary: `DNS resolution failed for ${host}`,
            details: { error: (err as Error).message },
            remediation: 'Check local DNS resolver and internet connectivity.',
          },
          options.runBy,
        ),
      );
    }
  }

  // 5. Cloudflare API reachability
  {
    const t0 = Date.now();
    try {
      const res = await fetch('https://api.cloudflare.com/client/v4/ips', {
        signal: AbortSignal.timeout(5000),
      });
      results.push(
        persistResult(
          {
            checkType: 'cloudflare_api',
            target: 'https://api.cloudflare.com/client/v4/ips',
            status: res.ok ? 'pass' : 'warn',
            durationMs: Date.now() - t0,
            summary: `Cloudflare API responded with HTTP ${res.status}`,
            details: { statusCode: res.status },
            remediation: res.ok ? null : 'Check firewall, proxy, or Cloudflare status page.',
          },
          options.runBy,
        ),
      );
    } catch (err) {
      results.push(
        persistResult(
          {
            checkType: 'cloudflare_api',
            target: 'https://api.cloudflare.com/client/v4/ips',
            status: 'fail',
            durationMs: Date.now() - t0,
            summary: 'Unable to reach Cloudflare API',
            details: { error: (err as Error).message },
            remediation: 'Verify outbound HTTPS access and proxy environment variables (HTTPS_PROXY).',
          },
          options.runBy,
        ),
      );
    }
  }

  // 6. Optional custom port / TLS check
  if (options.targetHost && options.targetPort) {
    const t0 = Date.now();
    const ok = await checkTcp(options.targetHost, options.targetPort, 2500);
    results.push(
      persistResult(
        {
          checkType: 'tcp',
          target: `${options.targetHost}:${options.targetPort}`,
          status: ok ? 'pass' : 'fail',
          durationMs: Date.now() - t0,
          summary: ok
            ? `TCP connection succeeded to ${options.targetHost}:${options.targetPort}`
            : `TCP connection failed to ${options.targetHost}:${options.targetPort}`,
          details: { host: options.targetHost, port: options.targetPort, connected: ok },
          remediation: ok ? null : 'Ensure the target service is running and listening on that port.',
        },
        options.runBy,
      ),
    );
  }

  // 7. System clock / proxy env check
  {
    const t0 = Date.now();
    const proxyVars = {
      HTTP_PROXY: Boolean(process.env.HTTP_PROXY || process.env.http_proxy),
      HTTPS_PROXY: Boolean(process.env.HTTPS_PROXY || process.env.https_proxy),
      NO_PROXY: Boolean(process.env.NO_PROXY || process.env.no_proxy),
    };
    results.push(
      persistResult(
        {
          checkType: 'clock',
          target: 'system',
          status: 'pass',
          durationMs: Date.now() - t0,
          summary: `Local UTC clock: ${new Date().toISOString()}`,
          details: {
            utcIso: new Date().toISOString(),
            timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            proxyConfigured: proxyVars,
          },
          remediation: null,
        },
        options.runBy,
      ),
    );
  }

  // 8. TLS check to api.cloudflare.com:443
  {
    const t0 = Date.now();
    const certInfo = await new Promise<{ ok: boolean; detail: Record<string, unknown> }>((resolve) => {
      const sock = tls.connect({
        host: 'api.cloudflare.com',
        port: 443,
        servername: 'api.cloudflare.com',
        timeout: 4000,
      });
      let done = false;
      const finish = (ok: boolean, detail: Record<string, unknown>) => {
        if (done) return;
        done = true;
        sock.destroy();
        resolve({ ok, detail });
      };
      sock.on('secureConnect', () => {
        const cert = sock.getPeerCertificate();
        finish(sock.authorized, {
          subject: cert.subject?.CN,
          validTo: cert.valid_to,
          protocol: sock.getProtocol(),
          authorized: sock.authorized,
        });
      });
      sock.on('error', (err) => finish(false, { error: err.message }));
      sock.on('timeout', () => finish(false, { error: 'TLS handshake timeout' }));
    });
    results.push(
      persistResult(
        {
          checkType: 'tls',
          target: 'api.cloudflare.com:443',
          status: certInfo.ok ? 'pass' : 'fail',
          durationMs: Date.now() - t0,
          summary: certInfo.ok
            ? 'TLS handshake verified with api.cloudflare.com:443'
            : 'TLS verification failed with api.cloudflare.com:443',
          details: certInfo.detail,
          remediation: certInfo.ok ? null : 'Check system CA certificates and system clock accuracy.',
        },
        options.runBy,
      ),
    );
  }

  return results;
}
