import { spawnSync } from 'node:child_process';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { ensureDatabaseReady } from '@/server/database/migrate';
import {
  cloudflareConnections,
  cloudflareTunnels,
  cloudflareZones,
  dnsRecords,
  gatewayRoutes,
  healthMonitors,
  projects,
  requestCollections,
  savedApiRequests,
  trafficRequests,
  webhookEndpoints,
} from '@/server/database/schema';
import { detectCloudflared } from '@/server/cloudflared/manager';
import { discoverListeningServices } from '@/server/discovery/ports';
import { runDiagnosticSuite } from '@/server/diagnostics/runner';
import {
  dockerComposeAction,
  dockerContainerAction,
  dockerContainerLogs,
  getDockerStatus,
  listDockerContainers,
  listDockerImages,
  listDockerNetworks,
  listDockerVolumes,
} from '@/server/docker/manager';
import {
  createLocalCertificate,
  detectCertificateTools,
  listLocalCertificates,
  removeLocalCertificate,
} from '@/server/network/certificates';
import {
  addLocalDomain,
  checkHostsFileStatus,
  listLocalDomains,
  removeLocalDomain,
} from '@/server/network/domains';
import { detectProjectDirectory } from '@/server/projects/detector';
import { validateOutboundUrl } from '@/server/security/validation';
import { checkDatabaseIntegrity, getDatabaseFileSizeBytes } from '@/server/database/client';
import {
  createConsistentBackup,
  deleteBackupRecord,
  optimizeDatabase,
  restoreConsistentBackup,
  verifyBackupChecksum,
} from '@/server/storage/maintenance';
import { backups } from '@/server/database/schema';
import { ensureAppDirectories, getAppPaths } from '@/server/storage/paths';
import { getMailSettings } from '@/server/mail/settings';
import { sendLocalTestEmail } from '@/server/mail/sender';
import {
  clearAllMailMessages,
  deleteMailMessage,
  getMailMessageDetail,
  getMailStats,
  listMailMessages,
} from '@/server/mail/storage';
import {
  createMailAlias,
  createMailDomain,
  createMailbox,
  deleteMailAlias,
  deleteMailDomain,
  getMailDomain,
  getMailbox,
  listMailAliases,
  listMailDomains,
  listMailboxes,
} from '@/server/mail/routing';
import {
  clearMailboxInbox,
  deleteMailboxSafely,
  listMailLogs,
} from '@/server/mail/deliveries';
import { isPortListening, readRuntimeMetadata } from '@/server/runtime/supervisor';
import { isPidAlive, terminatePidGracefully } from '@/server/platforms';
import { confirmAction, printOutput, statusTag } from './output';

export async function handleToolkitCommand(
  cmd: string,
  sub: string | undefined,
  rest: string[],
  flags: Record<string, string | boolean>,
): Promise<boolean> {
  // PROJECTS
  if (cmd === 'projects') {
    const { db } = ensureDatabaseReady();
    if (!sub || sub === 'list') {
      const rows = db.select().from(projects).all();
      printOutput(
        { projects: rows },
        rows.length === 0
          ? 'No projects registered. Use `connect projects import <path>`.'
          : rows.map((p) => `- ${p.name} (${p.framework || 'unknown'})  ${p.directoryPath}`).join('\n'),
        flags,
      );
      return true;
    }
    if (sub === 'import' || sub === 'add') {
      const target = path.resolve(rest[0] || process.cwd());
      if (!fs.existsSync(target)) {
        process.stderr.write(`Directory does not exist: ${target}\n`);
        process.exitCode = 1;
        return true;
      }
      const detected = detectProjectDirectory(target);
      const id = crypto.randomUUID();
      const name = (typeof flags.name === 'string' && flags.name) || path.basename(target);
      const slug = `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'project'}-${id.slice(0, 6)}`;
      db.insert(projects)
        .values({
          id,
          name,
          slug,
          directoryPath: target,
          framework: detected.framework,
          packageManager: detected.packageManager,
          defaultPort: detected.defaultPort,
          detectedMetadataJson: JSON.stringify(detected),
        })
        .run();
      printOutput(
        { id, name, slug, directoryPath: target, detected },
        `Imported project "${name}" (${detected.framework || 'custom'}) at ${target}`,
        flags,
      );
      return true;
    }
    if (sub === 'info') {
      const target = rest[0];
      const rows = db.select().from(projects).all();
      const found = target ? rows.find((p) => p.id === target || p.name === target) : rows[0];
      if (!found) {
        process.stderr.write('Project not found.\n');
        process.exitCode = 1;
        return true;
      }
      printOutput(found, `${found.name}\n  ID: ${found.id}\n  Path: ${found.directoryPath}\n  Framework: ${found.framework || 'unknown'}\n  Port: ${found.defaultPort ?? 'auto'}`, flags);
      return true;
    }
    if (sub === 'remove') {
      const target = rest[0];
      if (!target) {
        process.stderr.write('Usage: connect projects remove <id|name>\n');
        process.exitCode = 2;
        return true;
      }
      const rows = db.select().from(projects).all();
      const found = rows.find((p) => p.id === target || p.name === target);
      if (!found) {
        process.stderr.write(`Project not found: ${target}\n`);
        process.exitCode = 1;
        return true;
      }
      const ok = await confirmAction(`Remove project "${found.name}" from Connect? (source files untouched)`, Boolean(flags.yes));
      if (!ok) return true;
      db.delete(projects).where(eq(projects.id, found.id)).run();
      printOutput({ removed: found.id }, `Removed project "${found.name}".`, flags);
      return true;
    }
    if (sub === 'start' || sub === 'stop' || sub === 'restart' || sub === 'logs') {
      printOutput(
        { ok: false, message: `Use the web dashboard Projects view or start the project service after approving scripts for "${rest[0] || ''}".` },
        `Project "${sub}" requires approved service scripts in the dashboard (/projects).`,
        flags,
      );
      return true;
    }
  }

  // TUNNEL
  if (cmd === 'tunnel') {
    const { db } = ensureDatabaseReady();
    if (!sub || sub === 'list' || sub === 'status') {
      const rows = db.select().from(cloudflareTunnels).all();
      const cf = detectCloudflared();
      printOutput(
        { cloudflared: cf, tunnels: rows },
        `cloudflared: ${cf.installed ? `${cf.version} (${cf.executablePath})` : 'not installed'}\n` +
          (rows.length === 0 ? 'No Cloudflare tunnels synced.' : rows.map((t) => `- ${t.name} [${t.status}] (${t.remoteTunnelId})`).join('\n')),
        flags,
      );
      return true;
    }
    if (sub === 'quick') {
      const targetUrl = rest[0] || 'http://127.0.0.1:3000';
      const cf = detectCloudflared();
      if (!cf.installed || !cf.executablePath) {
        process.stderr.write('cloudflared is not installed. Install it from Infrastructure → cloudflared.\n');
        process.exitCode = 5;
        return true;
      }
      if (flags['dry-run']) {
        printOutput({ dryRun: true, targetUrl }, `[Dry run] Would run: ${cf.executablePath} tunnel --no-autoupdate --url ${targetUrl}`, flags);
        return true;
      }
      const ok = await confirmAction(`Expose ${targetUrl} publicly via trycloudflare.com?`, Boolean(flags.yes));
      if (!ok) return true;
      spawnSync(cf.executablePath, ['tunnel', '--no-autoupdate', '--url', targetUrl], { stdio: 'inherit' });
      return true;
    }
    printOutput(
      { ok: false, action: sub, message: `Manage tunnel "${sub}" in the dashboard (/cloudflare/tunnels) after connecting a Cloudflare account.` },
      `Manage named tunnel "${sub}" via the Connect dashboard at /cloudflare/tunnels.`,
      flags,
    );
    return true;
  }

  // CLOUDFLARE
  if (cmd === 'cloudflare') {
    const { db } = ensureDatabaseReady();
    if (!sub || sub === 'accounts' || sub === 'status') {
      const conns = db.select().from(cloudflareConnections).all();
      printOutput(
        { connections: conns.map((c) => ({ id: c.id, label: c.label, status: c.status, authMethod: c.authMethod })) },
        conns.length === 0
          ? 'No Cloudflare connections configured. Add a scoped API token in Dashboard → Cloudflare → Accounts.'
          : conns.map((c) => `- ${c.label} [${c.status}] (${c.authMethod})`).join('\n'),
        flags,
      );
      return true;
    }
    if (sub === 'zones') {
      const zones = db.select().from(cloudflareZones).all();
      printOutput(
        { zones },
        zones.length === 0 ? 'No Cloudflare zones synced.' : zones.map((z) => `- ${z.name} [${z.status}]`).join('\n'),
        flags,
      );
      return true;
    }
    if (sub === 'doctor') {
      const cf = detectCloudflared();
      const conns = db.select().from(cloudflareConnections).all();
      printOutput(
        { cloudflared: cf, connections: conns.length },
        `${statusTag(cf.installed ? 'PASS' : 'WARNING')} cloudflared: ${cf.installed ? cf.version : 'not installed'}\n${statusTag(conns.length > 0 ? 'PASS' : 'WARNING')} Cloudflare accounts: ${conns.length}`,
        flags,
      );
      return true;
    }
    printOutput(
      { action: sub, dashboardUrl: 'http://127.0.0.1:3080/cloudflare/accounts' },
      `Perform Cloudflare "${sub}" via Dashboard → Cloudflare → Accounts (http://127.0.0.1:3080/cloudflare/accounts).`,
      flags,
    );
    return true;
  }

  // DNS
  if (cmd === 'dns') {
    if (sub === 'lookup') {
      const host = rest[0] || 'api.cloudflare.com';
      const records = await dns.lookup(host, { all: true });
      printOutput({ host, records }, `${host}:\n${records.map((r) => `  ${r.address} (IPv${r.family})`).join('\n')}`, flags);
      return true;
    }
    const { db } = ensureDatabaseReady();
    if (!sub || sub === 'list') {
      const rows = db.select().from(dnsRecords).all();
      printOutput(
        { records: rows },
        rows.length === 0 ? 'No DNS records synced.' : rows.map((r) => `- ${r.type} ${r.name} -> ${r.content}`).join('\n'),
        flags,
      );
      return true;
    }
    printOutput(
      { action: sub, dashboardUrl: 'http://127.0.0.1:3080/cloudflare/domains' },
      `Manage DNS "${sub}" via Dashboard → Cloudflare → Domains & DNS.`,
      flags,
    );
    return true;
  }

  // PORTS
  if (cmd === 'ports') {
    if (sub === 'check' || sub === 'inspect') {
      const port = Number(rest[0]);
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        process.stderr.write('Usage: connect ports check <port>\n');
        process.exitCode = 2;
        return true;
      }
      const inUse = await new Promise<boolean>((resolve) => {
        const s = net.createConnection({ host: '127.0.0.1', port });
        s.setTimeout(600);
        s.on('connect', () => { s.destroy(); resolve(true); });
        s.on('error', () => { s.destroy(); resolve(false); });
        s.on('timeout', () => { s.destroy(); resolve(false); });
      });
      printOutput({ port, inUse }, `Port ${port}: ${inUse ? 'IN USE' : 'AVAILABLE'}`, flags);
      return true;
    }
    if (sub === 'find') {
      const startPort = Number(rest[0] || 3000);
      const found = await new Promise<number>((resolve, reject) => {
        const tryPort = (p: number) => {
          if (p > 65535) return reject(new Error('No free port found'));
          const srv = net.createServer();
          srv.once('error', () => tryPort(p + 1));
          srv.listen(p, '127.0.0.1', () => srv.close(() => resolve(p)));
        };
        tryPort(startPort);
      });
      printOutput({ port: found }, `Next available port: ${found}`, flags);
      return true;
    }
    const services = await discoverListeningServices({ probe: Boolean(flags.probe) });
    printOutput(
      { services },
      services.length === 0
        ? 'No listening TCP ports discovered.'
        : services.map((s) => `${String(s.port).padEnd(6)} ${s.listenAddress.padEnd(16)} ${(s.processName || '-').padEnd(18)} ${s.detectedServiceType}`).join('\n'),
      flags,
    );
    return true;
  }

  // DOMAINS
  if (cmd === 'domains') {
    if (!sub || sub === 'list' || sub === 'status') {
      const list = listLocalDomains();
      const hosts = checkHostsFileStatus();
      const map = new Map(hosts.map((h) => [h.domain, h.inHostsFile]));
      printOutput(
        { domains: list.map((d) => ({ ...d, inHostsFile: map.get(d.domain) ?? false })) },
        list.length === 0
          ? 'No local domains configured. Use `connect domains add app.test http://127.0.0.1:3000`.'
          : list.map((d) => `- ${d.domain} -> ${d.targetUrl} (hosts: ${map.get(d.domain) ? 'yes' : 'no'})`).join('\n'),
        flags,
      );
      return true;
    }
    if (sub === 'add') {
      const domain = rest[0];
      const targetUrl = rest[1] || 'http://127.0.0.1:3000';
      if (!domain) {
        process.stderr.write('Usage: connect domains add <domain> <targetUrl>\n');
        process.exitCode = 2;
        return true;
      }
      const created = addLocalDomain({ domain, targetUrl, https: Boolean(flags.https) });
      printOutput(created, `Added local domain mapping: ${created.domain} -> ${created.targetUrl}\nNote: /etc/hosts was not modified automatically.`, flags);
      return true;
    }
    if (sub === 'remove') {
      const domain = rest[0];
      if (!domain) {
        process.stderr.write('Usage: connect domains remove <domain>\n');
        process.exitCode = 2;
        return true;
      }
      const ok = removeLocalDomain(domain);
      printOutput({ removed: ok, domain }, ok ? `Removed local domain ${domain}.` : `Domain ${domain} not found.`, flags);
      return true;
    }
    if (sub === 'doctor') {
      const hosts = checkHostsFileStatus();
      printOutput({ hosts }, `Checked ${hosts.length} local domain(s).`, flags);
      return true;
    }
  }

  // CERTIFICATES
  if (cmd === 'certificates') {
    if (!sub || sub === 'list') {
      const certs = listLocalCertificates();
      const tools = detectCertificateTools();
      printOutput(
        { tools, certificates: certs },
        `Tools: openssl=${tools.openssl}, mkcert=${tools.mkcert}\n` +
          (certs.length === 0 ? 'No local certificates generated.' : certs.map((c) => `- ${c.domain} (expires ${c.expiresAt.slice(0, 10)}, trusted=${c.trusted})`).join('\n')),
        flags,
      );
      return true;
    }
    if (sub === 'create' || sub === 'renew') {
      const domain = rest[0] || 'localhost.test';
      const rec = createLocalCertificate(domain);
      printOutput(rec, `Created local self-signed certificate for ${rec.domain}\n  Cert: ${rec.certPath}\n  Key:  ${rec.keyPath} (0600)\nNote: OS trust store was not modified automatically.`, flags);
      return true;
    }
    if (sub === 'remove') {
      const domain = rest[0];
      if (!domain) {
        process.stderr.write('Usage: connect certificates remove <domain>\n');
        process.exitCode = 2;
        return true;
      }
      const ok = removeLocalCertificate(domain);
      printOutput({ removed: ok }, ok ? `Removed certificate for ${domain}.` : `Certificate not found for ${domain}.`, flags);
      return true;
    }
    printOutput(
      { action: sub, message: 'Modifying the OS trust store requires explicit user approval and manual confirmation.' },
      `Trust store operation "${sub}" requires explicit manual approval.`,
      flags,
    );
    return true;
  }

  // GATEWAY & TRAFFIC
  if (cmd === 'gateway') {
    const { db } = ensureDatabaseReady();
    if (sub === 'routes') {
      const routes = db.select().from(gatewayRoutes).all();
      printOutput(
        { routes },
        routes.length === 0 ? 'No gateway routes configured.' : routes.map((r) => `- ${r.publicHostname} -> ${r.originUrl} (${r.enabled ? 'enabled' : 'disabled'})`).join('\n'),
        flags,
      );
      return true;
    }
    const port = Number(process.env.HOSTQUBIX_GATEWAY_PORT || 9080);
    const listening = await new Promise<boolean>((resolve) => {
      const s = net.createConnection({ host: '127.0.0.1', port });
      s.setTimeout(500);
      s.on('connect', () => { s.destroy(); resolve(true); });
      s.on('error', () => { s.destroy(); resolve(false); });
      s.on('timeout', () => { s.destroy(); resolve(false); });
    });
    printOutput({ host: '127.0.0.1', port, listening }, `Gateway (127.0.0.1:${port}): ${listening ? 'RUNNING' : 'STOPPED'}`, flags);
    return true;
  }

  if (cmd === 'traffic') {
    const { db } = ensureDatabaseReady();
    if (!sub || sub === 'list') {
      const rows = db.select().from(trafficRequests).limit(25).all();
      printOutput(
        { requests: rows },
        rows.length === 0 ? 'No traffic captured yet.' : rows.map((r) => `${r.method.padEnd(7)} ${String(r.responseStatus ?? '-').padEnd(4)} ${r.path}`).join('\n'),
        flags,
      );
      return true;
    }
    if (sub === 'export') {
      const rows = db.select().from(trafficRequests).limit(200).all();
      const outFile = path.join(ensureAppDirectories().exportsDir, `traffic-${Date.now()}.json`);
      fs.writeFileSync(outFile, JSON.stringify(rows, null, 2), { mode: 0o600 });
      printOutput({ exported: rows.length, file: outFile }, `Exported ${rows.length} traffic record(s) to ${outFile}`, flags);
      return true;
    }
    printOutput({ action: sub, dashboardUrl: 'http://127.0.0.1:3080/traffic' }, `Inspect/replay traffic in Dashboard → Traffic Inspector (/traffic).`, flags);
    return true;
  }

  // API CLIENT
  if (cmd === 'api') {
    const { db } = ensureDatabaseReady();
    if (sub === 'collections') {
      const rows = db.select().from(requestCollections).all();
      printOutput({ collections: rows }, rows.length === 0 ? 'No API collections saved.' : rows.map((c) => `- ${c.name}`).join('\n'), flags);
      return true;
    }
    if (sub === 'history' || sub === 'export') {
      const rows = db.select().from(savedApiRequests).all();
      printOutput({ savedRequests: rows }, rows.length === 0 ? 'No saved API requests.' : rows.map((r) => `- ${r.method} ${r.name}: ${r.url}`).join('\n'), flags);
      return true;
    }
    if (sub === 'request') {
      const method = (rest[0] || 'GET').toUpperCase();
      const url = rest[1];
      if (!url) {
        process.stderr.write('Usage: connect api request <METHOD> <URL>\n');
        process.exitCode = 2;
        return true;
      }
      await validateOutboundUrl(url, { allowLoopback: true, allowPrivate: true, allowExternal: Boolean(flags.external) });
      const t0 = Date.now();
      const res = await fetch(url, { method, signal: AbortSignal.timeout(15_000) });
      const text = await res.text();
      printOutput(
        { status: res.status, durationMs: Date.now() - t0, body: text.slice(0, 8192) },
        `HTTP ${res.status} ${res.statusText} (${Date.now() - t0}ms)\n${text.slice(0, 2000)}`,
        flags,
      );
      return true;
    }
    printOutput({ action: sub, dashboardUrl: 'http://127.0.0.1:3080/devtools/api-client' }, 'Open API Client at /devtools/api-client.', flags);
    return true;
  }

  // WEBHOOKS
  if (cmd === 'webhooks') {
    const { db } = ensureDatabaseReady();
    if (!sub || sub === 'list') {
      const rows = db.select().from(webhookEndpoints).all();
      printOutput(
        { webhooks: rows },
        rows.length === 0 ? 'No webhook endpoints created.' : rows.map((w) => `- ${w.name}  /__hqx_webhook/${w.slug}`).join('\n'),
        flags,
      );
      return true;
    }
    printOutput({ action: sub, dashboardUrl: 'http://127.0.0.1:3080/devtools/webhooks' }, `Manage webhook "${sub}" in Dashboard → Webhooks (/devtools/webhooks).`, flags);
    return true;
  }

  // MONITOR
  if (cmd === 'monitor') {
    const { db } = ensureDatabaseReady();
    if (!sub || sub === 'list' || sub === 'status') {
      const rows = db.select().from(healthMonitors).all();
      printOutput(
        { monitors: rows },
        rows.length === 0 ? 'No health monitors configured.' : rows.map((m) => `- ${m.name} [${m.monitorType}] ${m.targetUrl || m.targetHost || '-'} (${m.currentStatus})`).join('\n'),
        flags,
      );
      return true;
    }
    printOutput({ action: sub, dashboardUrl: 'http://127.0.0.1:3080/monitoring' }, `Manage monitors in Dashboard → Health Checks (/monitoring).`, flags);
    return true;
  }

  // DOCKER
  if (cmd === 'docker') {
    if (!sub || sub === 'status') {
      const s = getDockerStatus();
      printOutput(s, `${statusTag(s.running ? 'PASS' : 'WARNING')} ${s.message}`, flags);
      if (!s.installed) process.exitCode = 5;
      return true;
    }
    if (sub === 'containers') {
      const r = listDockerContainers(true);
      printOutput(r, r.ok ? JSON.stringify(r.containers, null, 2) : r.error || 'Failed', flags);
      return true;
    }
    if (sub === 'images') {
      const r = listDockerImages();
      printOutput(r, r.ok ? JSON.stringify(r.images, null, 2) : r.error || 'Failed', flags);
      return true;
    }
    if (sub === 'volumes') {
      const r = listDockerVolumes();
      printOutput(r, r.ok ? JSON.stringify(r.volumes, null, 2) : r.error || 'Failed', flags);
      return true;
    }
    if (sub === 'networks') {
      const r = listDockerNetworks();
      printOutput(r, r.ok ? JSON.stringify(r.networks, null, 2) : r.error || 'Failed', flags);
      return true;
    }
    if (sub === 'start' || sub === 'stop' || sub === 'restart') {
      const r = dockerContainerAction(sub, rest[0] || '');
      printOutput(r, r.message, flags);
      if (!r.ok) process.exitCode = 1;
      return true;
    }
    if (sub === 'logs') {
      const r = dockerContainerLogs(rest[0] || '');
      printOutput(r, r.logs || r.error || '', flags);
      return true;
    }
    if (sub === 'compose') {
      const action = (rest[0] || 'ps') as 'up' | 'down' | 'ps' | 'logs';
      const r = dockerComposeAction(action, typeof flags.file === 'string' ? flags.file : undefined);
      printOutput(r, r.output, flags);
      return true;
    }
  }

  // DATABASE
  if (cmd === 'database') {
    const paths = getAppPaths();
    if (!sub || sub === 'status' || sub === 'check') {
      const { sqlite } = ensureDatabaseReady();
      const integrity = checkDatabaseIntegrity(sqlite);
      const sizeBytes = getDatabaseFileSizeBytes();
      printOutput(
        { file: paths.databaseFile, sizeBytes, integrity },
        `Database: ${paths.databaseFile}\nSize: ${(sizeBytes / 1024).toFixed(1)} KiB\nIntegrity: ${integrity.result}`,
        flags,
      );
      if (!integrity.ok) process.exitCode = 3;
      return true;
    }
    if (sub === 'migrate') {
      ensureDatabaseReady();
      printOutput({ ok: true, file: paths.databaseFile }, `Migrations verified for ${paths.databaseFile}.`, flags);
      return true;
    }
    if (sub === 'optimize') {
      const res = optimizeDatabase();
      printOutput(res, `Database optimized (integrity: ${res.integrity}).`, flags);
      return true;
    }
  }

  // BACKUP
  if (cmd === 'backup') {
    const { db } = ensureDatabaseReady();
    if (!sub || sub === 'list') {
      const rows = db.select().from(backups).all();
      printOutput(
        { backups: rows },
        rows.length === 0 ? 'No backups created yet.' : rows.map((b) => `- ${b.id}  ${b.name}  (${(b.sizeBytes / 1024).toFixed(1)} KiB)`).join('\n'),
        flags,
      );
      return true;
    }
    if (sub === 'create') {
      const created = await createConsistentBackup({ name: rest[0] });
      printOutput(created, `Backup created: ${created.filePath}\nSHA-256: ${created.checksumSha256}`, flags);
      return true;
    }
    if (sub === 'verify') {
      const res = verifyBackupChecksum(rest[0] || '');
      printOutput(res, `Checksum ${res.ok ? 'VERIFIED' : 'MISMATCH'} (exists=${res.exists})`, flags);
      if (!res.ok) process.exitCode = 3;
      return true;
    }
    if (sub === 'restore') {
      const id = rest[0];
      if (!id) {
        process.stderr.write('Usage: connect backup restore <id|filename>\n');
        process.exitCode = 2;
        return true;
      }
      const ok = await confirmAction(`Restore backup "${id}"? A safety recovery backup will be created first.`, Boolean(flags.yes));
      if (!ok) return true;
      const res = await restoreConsistentBackup(id);
      printOutput(res, `Restored from ${res.restoredFrom}\nRecovery backup: ${res.recoveryBackupPath}`, flags);
      return true;
    }
    if (sub === 'export') {
      const id = rest[0];
      const dest = rest[1];
      if (!id || !dest) {
        process.stderr.write('Usage: connect backup export <id> <destinationPath>\n');
        process.exitCode = 2;
        return true;
      }
      const rows = db.select().from(backups).all();
      const found = rows.find((b) => b.id === id || b.name === id || path.basename(b.filePath) === id);
      if (!found || !fs.existsSync(found.filePath)) {
        process.stderr.write(`Backup "${id}" not found.\n`);
        process.exitCode = 1;
        return true;
      }
      const resolvedDest = path.resolve(dest);
      fs.mkdirSync(path.dirname(resolvedDest), { recursive: true });
      fs.copyFileSync(found.filePath, resolvedDest);
      printOutput({ id: found.id, source: found.filePath, destination: resolvedDest }, `Exported backup ${found.id} to ${resolvedDest}`, flags);
      return true;
    }
    if (sub === 'delete') {
      const id = rest[0];
      if (!id) {
        process.stderr.write('Usage: connect backup delete <id>\n');
        process.exitCode = 2;
        return true;
      }
      const ok = await confirmAction(`Delete backup "${id}"?`, Boolean(flags.yes));
      if (!ok) return true;
      const deleted = deleteBackupRecord(id);
      printOutput({ deleted }, deleted ? `Deleted backup ${id}.` : `Backup ${id} not found.`, flags);
      return true;
    }
  }

  // MAIL
  if (cmd === 'mail') {
    const settings = getMailSettings();
    const checkHost = settings.host === '0.0.0.0' || settings.host === '::' ? '127.0.0.1' : settings.host;

    if (!sub || sub === 'status') {
      const listening = settings.enabled ? await isPortListening(checkHost, settings.port, 500) : false;
      const stats = getMailStats();
      const meta = readRuntimeMetadata();
      const data = {
        enabled: settings.enabled,
        listening,
        host: settings.host,
        port: settings.port,
        tlsMode: settings.tlsMode,
        authMode: settings.authMode,
        pid: meta?.components?.mail?.pid ?? null,
        stats,
      };
      printOutput(
        data,
        [
          `Connect Mail SMTP (${settings.host}:${settings.port})`,
          `  Enabled:   ${settings.enabled}`,
          `  Listening: ${listening}`,
          `  TLS/Auth:  ${settings.tlsMode} / ${settings.authMode}`,
          `  Messages:  ${stats.totalMessages} (${stats.unreadCount} unread, ${stats.receivedToday} today)`,
          `  Storage:   ${(stats.storageBytes / 1024).toFixed(1)} KiB`,
        ].join('\n'),
        flags,
      );
      return true;
    }

    if (sub === 'start' || sub === 'stop' || sub === 'restart') {
      const meta = readRuntimeMetadata();
      const mailPid = meta?.components?.mail?.pid ?? null;
      if (sub === 'stop' || sub === 'restart') {
        if (mailPid && isPidAlive(mailPid)) {
          terminatePidGracefully(mailPid, Boolean(flags.force));
          await new Promise((r) => setTimeout(r, 800));
        }
        if (sub === 'stop') {
          printOutput({ stopped: true, port: settings.port }, 'Requested connect-mail stop (if supervised, runtime restarts unless disabled in settings).', flags);
          return true;
        }
      }
      const listening = await isPortListening(checkHost, settings.port, 500);
      if (listening) {
        printOutput({ running: true, host: settings.host, port: settings.port }, `Connect Mail is already listening on ${settings.host}:${settings.port}.`, flags);
        return true;
      }
      const mailBundle = path.join(path.resolve(__dirname, '..'), 'processes', 'mail.js');
      if (!fs.existsSync(mailBundle)) {
        process.stderr.write(`Mail bundle not found at ${mailBundle}. Run \`npm run build\`.\n`);
        process.exitCode = 1;
        return true;
      }
      const { spawn } = await import('node:child_process');
      const paths = ensureAppDirectories();
      const logFd = fs.openSync(path.join(paths.logsDir, 'mail.log'), 'a', 0o600);
      const child = spawn(process.execPath, [mailBundle], {
        detached: true,
        shell: false,
        stdio: ['ignore', logFd, logFd],
        env: { ...process.env, CONNECT_HOME: paths.root },
      });
      fs.closeSync(logFd);
      child.unref();
      let ready = false;
      for (let i = 0; i < 15; i++) {
        await new Promise((r) => setTimeout(r, 250));
        if (await isPortListening(checkHost, settings.port, 400)) {
          ready = true;
          break;
        }
      }
      printOutput({ started: true, ready, pid: child.pid, host: settings.host, port: settings.port }, `Started connect-mail (PID ${child.pid}) on ${settings.host}:${settings.port} (ready=${ready}).`, flags);
      if (!ready) process.exitCode = 1;
      return true;
    }

    if (sub === 'inbox' || sub === 'list') {
      const res = listMailMessages({
        search: typeof flags.search === 'string' ? flags.search : undefined,
        unreadOnly: Boolean(flags.unread),
        starredOnly: Boolean(flags.starred),
        limit: typeof flags.limit === 'string' ? Number(flags.limit) : 25,
      });
      printOutput(
        res,
        res.messages.length === 0
          ? 'Inbox is empty.'
          : res.messages
              .map((m) => `${m.isRead ? ' ' : '*'} ${m.id.slice(0, 8)}  ${(m.fromAddress || m.smtpEnvelopeFrom || '?').padEnd(24)}  ${m.subject || '(no subject)'}`)
              .join('\n'),
        flags,
      );
      return true;
    }

    if (sub === 'show') {
      const id = rest[0];
      if (!id) {
        process.stderr.write('Usage: connect mail show <id>\n');
        process.exitCode = 2;
        return true;
      }
      const list = listMailMessages({ limit: 200 }).messages;
      const resolvedId = list.find((m) => m.id === id || m.id.startsWith(id))?.id ?? id;
      const detail = getMailMessageDetail(resolvedId);
      if (!detail) {
        process.stderr.write(`Message "${id}" not found.\n`);
        process.exitCode = 1;
        return true;
      }
      printOutput(
        detail,
        [
          `Subject: ${detail.subject || '(no subject)'}`,
          `From:    ${detail.fromHeader || detail.smtpEnvelopeFrom}`,
          `To:      ${detail.toHeader || detail.smtpEnvelopeTo.join(', ')}`,
          `Date:    ${detail.receivedAt}`,
          `Size:    ${detail.sizeBytes} bytes (${detail.attachments.length} attachment(s))`,
          `Score:   ${detail.analysis.score}/100`,
          '',
          detail.textBody || detail.snippet || '(no text body)',
        ].join('\n'),
        flags,
      );
      return true;
    }

    if (sub === 'delete') {
      const id = rest[0];
      if (!id) {
        process.stderr.write('Usage: connect mail delete <id>\n');
        process.exitCode = 2;
        return true;
      }
      const list = listMailMessages({ limit: 200 }).messages;
      const resolvedId = list.find((m) => m.id === id || m.id.startsWith(id))?.id ?? id;
      const ok = await confirmAction(`Delete captured email ${resolvedId}?`, Boolean(flags.yes));
      if (!ok) return true;
      const deleted = deleteMailMessage(resolvedId);
      printOutput({ deleted, id: resolvedId }, deleted ? `Deleted email ${resolvedId}.` : `Email ${resolvedId} not found.`, flags);
      if (!deleted) process.exitCode = 1;
      return true;
    }

    if (sub === 'clear') {
      const ok = await confirmAction('Permanently delete ALL captured local emails and attachments?', Boolean(flags.yes));
      if (!ok) return true;
      const res = clearAllMailMessages();
      printOutput(res, `Cleared ${res.deleted} email(s).`, flags);
      return true;
    }

    if (sub === 'stats') {
      const stats = getMailStats();
      printOutput(stats, JSON.stringify(stats, null, 2), flags);
      return true;
    }

    if (sub === 'test') {
      const kind = (typeof flags.kind === 'string' ? flags.kind : 'multipart') as 'text' | 'html' | 'attachment' | 'multipart';
      const to = typeof flags.to === 'string' ? flags.to : 'developer@example.test';
      const from = typeof flags.from === 'string' ? flags.from : 'sender@example.test';
      const res = await sendLocalTestEmail({ kind, from, to });
      printOutput(res, `Sent test email (${kind}) to ${res.host}:${res.port} (messageId=${res.messageId}).`, flags);
      return true;
    }

    if (sub === 'config') {
      printOutput(settings, JSON.stringify(settings, null, 2), flags);
      return true;
    }

    if (sub === 'logs') {
      const logs = listMailLogs({
        severity: typeof flags.severity === 'string' ? flags.severity : undefined,
        eventType: typeof flags.type === 'string' ? flags.type : undefined,
        limit: typeof flags.limit === 'string' ? Number(flags.limit) : 50,
      });
      printOutput(
        logs,
        logs.events.length === 0
          ? 'No mail events recorded.'
          : logs.events.map((e) => `${e.createdAt} [${e.severity.toUpperCase()}] ${e.eventType}: ${e.summary}`).join('\n'),
        flags,
      );
      return true;
    }

    if (sub === 'domain') {
      const action = rest[0] || 'list';
      if (action === 'list') {
        const domains = listMailDomains();
        printOutput({ domains }, domains.map((d) => `- ${d.name}${d.isDefault ? ' (default)' : ''}  mailboxes=${d.mailboxCount} policy=${d.unknownRecipientPolicy}`).join('\n'), flags);
        return true;
      }
      if (action === 'create') {
        const name = rest[1];
        if (!name) { process.stderr.write('Usage: connect mail domain create <domain>\n'); process.exitCode = 2; return true; }
        const dom = createMailDomain({ name });
        printOutput(dom, `Created local email domain: ${dom.name}`, flags);
        return true;
      }
      if (action === 'delete') {
        const name = rest[1];
        if (!name) { process.stderr.write('Usage: connect mail domain delete <domain>\n'); process.exitCode = 2; return true; }
        const dom = getMailDomain(name);
        if (!dom) { process.stderr.write(`Domain "${name}" not found.\n`); process.exitCode = 1; return true; }
        const ok = await confirmAction(`Delete domain "${dom.name}"?`, Boolean(flags.yes));
        if (!ok) return true;
        const res = deleteMailDomain(dom.id);
        printOutput(res, res.ok ? `Deleted domain ${dom.name}.` : res.error || 'Failed.', flags);
        if (!res.ok) process.exitCode = 1;
        return true;
      }
    }

    if (sub === 'mailbox') {
      const action = rest[0] || 'list';
      if (action === 'list') {
        const mbs = listMailboxes();
        printOutput({ mailboxes: mbs }, mbs.map((m) => `- ${m.address.padEnd(30)} ${m.displayName}  msgs=${m.totalMessages} unread=${m.unreadCount}`).join('\n'), flags);
        return true;
      }
      if (action === 'create') {
        const addr = rest[1] || '';
        const [user, domName] = addr.split('@');
        if (!user || !domName) { process.stderr.write('Usage: connect mail mailbox create <user@domain.test>\n'); process.exitCode = 2; return true; }
        const dom = getMailDomain(domName) ?? createMailDomain({ name: domName });
        const displayName = typeof flags.name === 'string' ? flags.name : user;
        const mb = createMailbox({ displayName, username: user, domainId: dom.id });
        printOutput(mb, `Created mailbox ${mb.address} (${mb.displayName})`, flags);
        return true;
      }
      if (action === 'show') {
        const mb = getMailbox(rest[1] || '');
        if (!mb) { process.stderr.write('Mailbox not found.\n'); process.exitCode = 1; return true; }
        printOutput(mb, `${mb.displayName} <${mb.address}>\n  Status: ${mb.status}\n  Messages: ${mb.totalMessages} (${mb.unreadCount} unread)\n  Storage: ${(mb.storageBytes / 1024).toFixed(1)} KiB`, flags);
        return true;
      }
      if (action === 'clear') {
        const mb = getMailbox(rest[1] || '');
        if (!mb) { process.stderr.write('Mailbox not found.\n'); process.exitCode = 1; return true; }
        const ok = await confirmAction(`Clear all messages from ${mb.address}?`, Boolean(flags.yes));
        if (!ok) return true;
        const res = clearMailboxInbox(mb.id, true);
        printOutput(res, `Cleared ${res.deleted} delivery(ies) from ${mb.address}.`, flags);
        return true;
      }
      if (action === 'delete') {
        const mb = getMailbox(rest[1] || '');
        if (!mb) { process.stderr.write('Mailbox not found.\n'); process.exitCode = 1; return true; }
        const ok = await confirmAction(`Delete mailbox ${mb.address}?`, Boolean(flags.yes));
        if (!ok) return true;
        const res = deleteMailboxSafely(mb.id);
        printOutput(res, res.ok ? `Deleted mailbox ${mb.address}.` : res.error || 'Failed.', flags);
        if (!res.ok) process.exitCode = 1;
        return true;
      }
    }

    if (sub === 'alias') {
      const action = rest[0] || 'list';
      if (action === 'list') {
        const aliases = listMailAliases();
        printOutput({ aliases }, aliases.length ? aliases.map((a) => `- ${a.address} -> ${a.targetMailboxAddress}`).join('\n') : 'No aliases configured.', flags);
        return true;
      }
      if (action === 'create') {
        const [aliasAddr = '', targetAddr = ''] = [rest[1], rest[2]];
        const [user, domName] = aliasAddr.split('@');
        const targetMb = getMailbox(targetAddr);
        if (!user || !domName || !targetMb) {
          process.stderr.write('Usage: connect mail alias create <alias@domain.test> <target@domain.test>\n');
          process.exitCode = 2;
          return true;
        }
        const dom = getMailDomain(domName) ?? createMailDomain({ name: domName });
        const alias = createMailAlias({ domainId: dom.id, username: user, targetMailboxId: targetMb.id });
        printOutput(alias, `Created alias ${alias.address} -> ${alias.targetMailboxAddress}`, flags);
        return true;
      }
      if (action === 'delete') {
        const target = rest[1] || '';
        const found = listMailAliases().find((a) => a.id === target || a.address === target.toLowerCase());
        if (!found) { process.stderr.write('Alias not found.\n'); process.exitCode = 1; return true; }
        deleteMailAlias(found.id);
        printOutput({ deleted: true, id: found.id }, `Deleted alias ${found.address}.`, flags);
        return true;
      }
    }

    if (sub === 'messages') {
      const action = rest[0] || 'list';
      if (action === 'list') {
        const res = listMailMessages({ limit: 25 });
        printOutput(res, res.messages.length ? res.messages.map((m) => `${m.isRead ? ' ' : '*'} ${m.id.slice(0, 8)}  ${m.subject || '(no subject)'}`).join('\n') : 'No messages.', flags);
        return true;
      }
      if (action === 'show' && rest[1]) {
        const d = getMailMessageDetail(rest[1]);
        if (!d) { process.stderr.write('Message not found.\n'); process.exitCode = 1; return true; }
        printOutput(d, `${d.subject}\nFrom: ${d.fromHeader}\nTo: ${d.toHeader}\n\n${d.textBody || d.snippet}`, flags);
        return true;
      }
      if (action === 'delete' && rest[1]) {
        const ok = await confirmAction(`Delete message ${rest[1]}?`, Boolean(flags.yes));
        if (!ok) return true;
        const deleted = deleteMailMessage(rest[1]);
        printOutput({ deleted }, deleted ? `Deleted ${rest[1]}.` : 'Message not found.', flags);
        return true;
      }
    }

    if (sub === 'doctor') {
      const paths = getAppPaths();
      const listening = settings.enabled ? await isPortListening(checkHost, settings.port, 500) : false;
      const checks = [
        { check: 'mail-enabled', status: settings.enabled ? 'PASS' : 'WARNING', message: settings.enabled ? 'Enabled' : 'Disabled in settings' },
        { check: 'mail-listener', status: listening ? 'PASS' : settings.enabled ? 'WARNING' : 'SKIPPED', message: `${settings.host}:${settings.port} (${listening ? 'listening' : 'not listening'})` },
        { check: 'mail-storage', status: fs.existsSync(paths.mailDir) ? 'PASS' : 'WARNING', message: paths.mailDir },
        { check: 'localhost-default', status: !settings.allowRemote ? 'PASS' : 'WARNING', message: settings.allowRemote ? 'Remote binding enabled (ensure auth + TLS)' : 'Restricted to localhost' },
        { check: 'relay-safety', status: !settings.relayEnabled ? 'PASS' : 'WARNING', message: settings.relayEnabled ? `Enabled (${settings.relayAllowlist.length} allowlisted recipients)` : 'Disabled (capture-only)' },
      ];
      printOutput({ checks }, checks.map((c) => `${statusTag(c.status)} ${c.check.padEnd(20)} ${c.message}`).join('\n'), flags);
      return true;
    }
  }

  // DIAGNOSTICS
  if (cmd === 'diagnostics') {
    if (sub === 'dns') {
      const host = rest[0] || 'api.cloudflare.com';
      const records = await dns.lookup(host, { all: true });
      printOutput({ host, records }, records.map((r) => `${r.address} (IPv${r.family})`).join('\n'), flags);
      return true;
    }
    if (sub === 'tcp') {
      const host = rest[0] || '127.0.0.1';
      const port = Number(rest[1] || 3080);
      const ok = await new Promise<boolean>((resolve) => {
        const s = net.createConnection({ host, port });
        s.setTimeout(2500);
        s.on('connect', () => { s.destroy(); resolve(true); });
        s.on('error', () => { s.destroy(); resolve(false); });
        s.on('timeout', () => { s.destroy(); resolve(false); });
      });
      printOutput({ host, port, connected: ok }, `TCP ${host}:${port} -> ${ok ? 'OPEN' : 'CLOSED'}`, flags);
      return true;
    }
    const results = await runDiagnosticSuite({ targetHost: rest[0], targetPort: rest[1] ? Number(rest[1]) : undefined });
    if (sub === 'export') {
      const outFile = path.join(ensureAppDirectories().exportsDir, `diagnostics-${Date.now()}.json`);
      fs.writeFileSync(outFile, JSON.stringify({ generatedAt: new Date().toISOString(), results }, null, 2), { mode: 0o600 });
      printOutput({ file: outFile, results }, `Diagnostics exported to ${outFile}`, flags);
      return true;
    }
    printOutput(
      { results },
      results.map((r) => `${statusTag(r.status)} ${r.checkType.padEnd(16)} ${r.summary} (${r.durationMs}ms)`).join('\n'),
      flags,
    );
    return true;
  }

  return false;
}
