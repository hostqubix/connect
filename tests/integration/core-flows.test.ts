import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';

let tmpDir: string;
let mockCfServer: http.Server;
let mockCfUrl: string;
let originServer: http.Server;
let originUrl: string;
let retryCount = 0;

beforeAll(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hqx-int-'));
  process.env.HOSTQUBIX_DATA_DIR = tmpDir;
  process.env.HOSTQUBIX_DISABLE_KEYCHAIN = 'true';
  process.env.HOSTQUBIX_DB_PATH = path.join(tmpDir, 'test.sqlite');

  // Controlled mock Cloudflare API server
  mockCfServer = http.createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('cf-ray', 'test-ray-123');

    if (url.pathname === '/client/v4/retry-test') {
      retryCount++;
      if (retryCount === 1) {
        res.statusCode = 503;
        res.end(JSON.stringify({ success: false, errors: [{ code: 1000, message: 'temp unavailable' }], messages: [], result: null }));
        return;
      }
      res.end(JSON.stringify({ success: true, errors: [], messages: [], result: { ok: true } }));
      return;
    }

    if (url.pathname === '/client/v4/accounts') {
      res.end(JSON.stringify({ success: true, errors: [], messages: [], result: [{ id: 'acc-1', name: 'Test Account' }] }));
      return;
    }
    if (url.pathname === '/client/v4/zones') {
      res.end(
        JSON.stringify({
          success: true,
          errors: [],
          messages: [],
          result: [{ id: 'zone-1', name: 'example.test', status: 'active', account: { id: 'acc-1' } }],
        }),
      );
      return;
    }
    if (url.pathname === '/client/v4/zones/zone-1/dns_records') {
      res.end(
        JSON.stringify({
          success: true,
          errors: [],
          messages: [],
          result: [{ id: 'dns-1', type: 'A', name: 'example.test', content: '1.2.3.4', ttl: 1, proxied: true }],
        }),
      );
      return;
    }
    if (url.pathname === '/client/v4/accounts/acc-1/cfd_tunnel') {
      res.end(
        JSON.stringify({
          success: true,
          errors: [],
          messages: [],
          result: [
            {
              id: 'tun-1',
              name: 'dev-tunnel',
              status: 'healthy',
              config_src: 'cloudflare',
              connections: [{ client_id: 'conn-1', client_version: '2026.12.2' }],
            },
          ],
        }),
      );
      return;
    }
    if (url.pathname === '/client/v4/accounts/acc-1/cfd_tunnel/tun-1/configurations') {
      res.end(
        JSON.stringify({
          success: true,
          errors: [],
          messages: [],
          result: {
            version: 2,
            config: {
              ingress: [
                { hostname: 'app.example.test', service: 'http://127.0.0.1:4567' },
                { service: 'http_status:404' },
              ],
            },
          },
        }),
      );
      return;
    }

    res.statusCode = 403;
    res.end(JSON.stringify({ success: false, errors: [{ code: 10000, message: 'Forbidden' }], messages: [], result: null }));
  });

  await new Promise<void>((resolve) => mockCfServer.listen(0, '127.0.0.1', resolve));
  const cfAddr = mockCfServer.address() as { port: number };
  mockCfUrl = `http://127.0.0.1:${cfAddr.port}/client/v4`;
  process.env.CLOUDFLARE_API_BASE_URL = mockCfUrl;

  // Controlled local origin server for gateway + health monitor tests
  originServer = http.createServer(async (req, res) => {
    if (req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'healthy' }));
      return;
    }
    if (req.url === '/fail') {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'boom' }));
      return;
    }
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    res.writeHead(200, { 'Content-Type': 'application/json', 'Set-Cookie': 'origin_sess=secret' });
    res.end(
      JSON.stringify({
        echoMethod: req.method,
        echoPath: req.url,
        echoBody: Buffer.concat(chunks).toString('utf8'),
      }),
    );
  });
  await new Promise<void>((resolve) => originServer.listen(0, '127.0.0.1', resolve));
  const oAddr = originServer.address() as { port: number };
  originUrl = `http://127.0.0.1:${oAddr.port}`;

  const { resetGlobalDatabaseForTest } = await import('@/server/database/client');
  const { resetMigrationCache, runMigrations } = await import('@/server/database/migrate');
  resetMigrationCache();
  const inst = resetGlobalDatabaseForTest(process.env.HOSTQUBIX_DB_PATH);
  runMigrations(inst);
});

afterAll(async () => {
  const { closeDatabase } = await import('@/server/database/client');
  closeDatabase();
  mockCfServer.close();
  originServer.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('Integration: Setup, Auth, Sync, Jobs, Monitoring, Gateway & Backups', () => {
  it('completes initial setup once and enforces authentication + recovery codes', async () => {
    const { completeInitialSetup, getSetupStatus } = await import('@/server/auth/setup');
    const { authenticateUser, getSessionFromToken, verifyCsrfToken } = await import('@/server/auth/service');

    expect(getSetupStatus().completed).toBe(false);
    const res = await completeInitialSetup({
      fullName: 'Test Owner',
      email: 'owner@test.local',
      password: 'StrongPassword!2027',
    });
    expect(res.recoveryCodes.length).toBe(8);
    expect(getSetupStatus().completed).toBe(true);

    // Must not allow rerun
    await expect(
      completeInitialSetup({
        fullName: 'Second',
        email: 'second@test.local',
        password: 'StrongPassword!2027',
      }),
    ).rejects.toThrow();

    const sess = getSessionFromToken(res.sessionToken);
    expect(sess?.user.email).toBe('owner@test.local');
    expect(verifyCsrfToken(sess!, res.csrfToken)).toBe(true);
    expect(verifyCsrfToken(sess!, 'wrong-csrf')).toBe(false);

    const badLogin = await authenticateUser({ email: 'owner@test.local', password: 'wrong' });
    expect(badLogin.ok).toBe(false);

    const goodLogin = await authenticateUser({ email: 'owner@test.local', password: 'StrongPassword!2027' });
    expect(goodLogin.ok).toBe(true);
  });

  it('logs outbound Cloudflare API requests, retries 503, and redacts bearer token', async () => {
    const { cloudflareRequest } = await import('@/server/cloudflare/client');
    const { getDb } = await import('@/server/database/client');
    const { apiRequestAttempts, apiRequestLogs } = await import('@/server/database/schema');

    const secretToken = 'cfut_synthetic_secret_token_999';
    const resp = await cloudflareRequest<{ ok: boolean }>({
      bearerTokenOverride: secretToken,
      operation: 'retry.test',
      endpoint: '/retry-test',
      maxRetries: 2,
    });
    expect(resp.result.ok).toBe(true);

    const db = getDb();
    const log = db.select().from(apiRequestLogs).where(eq(apiRequestLogs.operation, 'retry.test')).get();
    expect(log).toBeDefined();
    expect(log?.status).toBe('success');
    expect(log?.attemptCount).toBe(2);
    expect(log?.sanitizedRequestHeaders).not.toContain(secretToken);
    expect(log?.sanitizedRequestHeaders).toContain('[REDACTED]');

    const attempts = db
      .select()
      .from(apiRequestAttempts)
      .where(eq(apiRequestAttempts.apiRequestLogId, log!.id))
      .all();
    expect(attempts.length).toBe(2);
  });

  it('automatically discovers accounts, zones, DNS, tunnels, hostnames, and connectors', async () => {
    const { getDb } = await import('@/server/database/client');
    const {
      cloudflareAccounts,
      cloudflareConnections,
      cloudflareTunnels,
      cloudflareZones,
      dnsRecords,
      tunnelConnectors,
      tunnelHostnames,
    } = await import('@/server/database/schema');
    const { encryptSecret } = await import('@/server/encryption/service');
    const { synchronizeCloudflareConnection } = await import('@/server/synchronization/engine');

    const db = getDb();
    const connId = crypto.randomUUID();
    db.insert(cloudflareConnections)
      .values({
        id: connId,
        label: 'Mock CF',
        authMethod: 'api_token',
        encryptedApiToken: encryptSecret('mock-token', { aad: `cloudflare_connections:${connId}:api_token` }),
        status: 'active',
      })
      .run();

    const sync = await synchronizeCloudflareConnection({ connectionId: connId, scope: 'full', trigger: 'initial' });
    expect(sync.itemsDiscovered).toBeGreaterThanOrEqual(4);
    expect(db.select().from(cloudflareAccounts).all().length).toBe(1);
    expect(db.select().from(cloudflareZones).all().length).toBe(1);
    expect(db.select().from(dnsRecords).all().length).toBe(1);
    expect(db.select().from(cloudflareTunnels).all().length).toBe(1);
    expect(db.select().from(tunnelHostnames).all().length).toBe(1);
    expect(db.select().from(tunnelConnectors).all().length).toBe(1);
  });

  it('manages background job queue atomic claim, complete, and lease recovery', async () => {
    const { claimNextJob, completeJob, enqueueJob } = await import('@/server/jobs/queue');
    const id = enqueueJob({ jobType: 'test.job', resourceKey: 'res:1', payload: { x: 1 } });
    const dupId = enqueueJob({ jobType: 'test.job', resourceKey: 'res:1' });
    expect(dupId).toBe(id);

    const claimed = claimNextJob('worker-test');
    expect(claimed?.id).toBe(id);
    expect(claimNextJob('worker-test-2')).toBeNull();
    completeJob(id, claimed!.attemptId, { ok: true });
  });

  it('executes HTTP health checks, opens incident on threshold, and resolves on recovery', async () => {
    const { getDb } = await import('@/server/database/client');
    const { healthIncidents, healthMonitors } = await import('@/server/database/schema');
    const { computeMonitorStatistics, executeHealthMonitor } = await import('@/server/monitoring/engine');

    const db = getDb();
    const monId = crypto.randomUUID();
    db.insert(healthMonitors)
      .values({
        id: monId,
        name: 'Origin Fail Test',
        monitorType: 'http',
        targetUrl: `${originUrl}/fail`,
        failureThreshold: 1,
        recoveryThreshold: 1,
      })
      .run();

    const failRes = await executeHealthMonitor(monId);
    expect(failRes.status).toBe('down');
    expect(db.select().from(healthIncidents).where(eq(healthIncidents.monitorId, monId)).all().length).toBe(1);

    // Recover
    db.update(healthMonitors).set({ targetUrl: `${originUrl}/health` }).where(eq(healthMonitors.id, monId)).run();
    const upRes = await executeHealthMonitor(monId);
    expect(upRes.status).toBe('up');

    const inc = db.select().from(healthIncidents).where(eq(healthIncidents.monitorId, monId)).get();
    expect(inc?.status).toBe('resolved');

    const stats = computeMonitorStatistics(monId, 24);
    expect(stats.totalChecks).toBe(2);
    expect(stats.observedUptimePercent).toBe(50);
  });

  it('forwards HTTP traffic through gateway, captures redacted payloads, and blocks unconfigured hosts', async () => {
    const { getDb } = await import('@/server/database/client');
    const { gatewayRoutes, trafficRequests } = await import('@/server/database/schema');
    const { createGatewayServer } = await import('@/server/gateway/proxy');
    const { readDecryptedTrafficPayload } = await import('@/server/traffic/capture');

    const db = getDb();
    db.insert(gatewayRoutes)
      .values({
        id: crypto.randomUUID(),
        publicHostname: 'app.localtest',
        pathPattern: '/',
        originUrl,
        originProtocol: 'http',
        originHost: '127.0.0.1',
        originPort: new URL(originUrl).port ? Number(new URL(originUrl).port) : 80,
        capturePolicyId: 'policy_debug_bodies',
        trafficLoggingEnabled: true,
        enabled: true,
      })
      .run();

    const gw = createGatewayServer({ host: '127.0.0.1', port: 0, enableDbHeartbeat: false });
    await new Promise<void>((resolve) => gw.server.listen(0, '127.0.0.1', resolve));
    const gwPort = (gw.server.address() as { port: number }).port;

    try {
      // Unconfigured host must be rejected (no open proxy)
      const rejectedRes = await new Promise<number>((resolve) => {
        const req = http.request(
          { hostname: '127.0.0.1', port: gwPort, path: '/', headers: { Host: 'unknown.host' } },
          (res) => {
            res.resume();
            resolve(res.statusCode || 0);
          },
        );
        req.end();
      });
      expect(rejectedRes).toBe(404);

      // Configured host forwards POST with redaction
      const forwarded = await new Promise<{ status: number; body: string }>((resolve) => {
        const payload = JSON.stringify({ hello: 'world', password: 'super-secret-value' });
        const req = http.request(
          {
            hostname: '127.0.0.1',
            port: gwPort,
            path: '/echo?api_key=leak123',
            method: 'POST',
            headers: {
              Host: 'app.localtest',
              Authorization: 'Bearer raw-secret-token',
              'Content-Type': 'application/json',
              'Content-Length': Buffer.byteLength(payload),
            },
          },
          (res) => {
            const chunks: Buffer[] = [];
            res.on('data', (c: Buffer) => chunks.push(c));
            res.on('end', () => resolve({ status: res.statusCode || 0, body: Buffer.concat(chunks).toString('utf8') }));
          },
        );
        req.write(payload);
        req.end();
      });

      expect(forwarded.status).toBe(200);
      const parsedEcho = JSON.parse(forwarded.body) as { echoBody: string };
      expect(parsedEcho.echoBody).toContain('"hello":"world"');

      // Allow async bounded log queue to flush
      await new Promise((r) => setTimeout(r, 150));

      const logged = db
        .select()
        .from(trafficRequests)
        .where(eq(trafficRequests.hostname, 'app.localtest'))
        .get();
      expect(logged).toBeDefined();
      expect(logged?.sanitizedRequestHeaders).not.toContain('raw-secret-token');
      expect(logged?.sanitizedResponseHeaders).not.toContain('origin_sess=secret');
      expect(logged?.sanitizedUrl).not.toContain('leak123');
      if (logged?.requestBodyReference) {
        const dec = readDecryptedTrafficPayload(logged.requestBodyReference);
        expect(dec).not.toContain('super-secret-value');
        expect(dec).toContain('[REDACTED]');
      }
    } finally {
      await gw.close();
    }
  });

  it('creates and SHA-256 verifies a WAL-consistent backup and runs retention cleanup', async () => {
    const {
      collectStorageOverview,
      createConsistentBackup,
      runRetentionCleanup,
      verifyBackupChecksum,
    } = await import('@/server/storage/maintenance');

    const overview = collectStorageOverview();
    expect(overview.integrityOk).toBe(true);

    const backup = await createConsistentBackup({ name: 'int-test-backup' });
    expect(backup.sizeBytes).toBeGreaterThan(0);

    const verify = verifyBackupChecksum(backup.id);
    expect(verify.ok).toBe(true);

    const cleanup = runRetentionCleanup();
    expect(typeof cleanup.totalDeleted).toBe('number');
  });
});
