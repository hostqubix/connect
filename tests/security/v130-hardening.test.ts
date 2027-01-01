import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { hashPassword } from '@/server/auth/password';
import { consumeRecoveryCode, generateRecoveryCodes } from '@/server/auth/service';
import { recoverInterruptedApiLogs, scrubLeakedApiRequestLogs } from '@/server/cloudflare/client';
import { clearKeyCache } from '@/server/encryption/key-store';
import { encryptSecret } from '@/server/encryption/service';
import { createGatewayServer } from '@/server/gateway/proxy';
import { claimNextJob, completeJob, enqueueJob, failJob, renewJobLease } from '@/server/jobs/queue';
import { redactCloudflarePayload } from '@/server/security/redaction';
import {
  isAllowedLocalHostHeader,
  isSafeRedirectOrigin,
  validateOriginRequestTarget,
} from '@/server/security/validation';
import { createConsistentBackup } from '@/server/storage/maintenance';
import { ensureAppDirectories } from '@/server/storage/paths';

let tmpDir: string;

beforeAll(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'connect-v130-sec-'));
  process.env.CONNECT_DATA_DIR = tmpDir;
  process.env.HOSTQUBIX_DISABLE_KEYCHAIN = 'true';
  process.env.HOSTQUBIX_DB_PATH = path.join(tmpDir, 'database', 'connect.sqlite');
  clearKeyCache();
  ensureAppDirectories(tmpDir);

  const { resetGlobalDatabaseForTest } = await import('@/server/database/client');
  const { resetMigrationCache, runMigrations } = await import('@/server/database/migrate');
  resetMigrationCache();
  const inst = resetGlobalDatabaseForTest(process.env.HOSTQUBIX_DB_PATH);
  runMigrations(inst);
});

afterAll(async () => {
  const { closeDatabase } = await import('@/server/database/client');
  closeDatabase();
  clearKeyCache();
  delete process.env.CONNECT_DATA_DIR;
  delete process.env.HOSTQUBIX_DB_PATH;
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('v1.3.0 Security & Reliability Hardening', () => {
  it('redacts Cloudflare tunnel connector tokens on token endpoints and scrubs historical logs', async () => {
    const fakeToken = 'eyJhIjoiYWJjZGVmIiwidCI6IjEyMzQ1NiIsInMiOiJzdXBlcnNlY3JldCJ9';
    const redactedGet = redactCloudflarePayload(
      { success: true, result: fakeToken, errors: [], messages: [] },
      '/accounts/acct123/cfd_tunnel/tun456/token',
      'tunnels.get_token',
    ) as { result: string };
    expect(redactedGet.result).toBe('[REDACTED]');

    const redactedCreate = redactCloudflarePayload(
      { success: true, result: { id: 'tun456', name: 'dev', token: fakeToken }, errors: [] },
      '/accounts/acct123/cfd_tunnel',
      'tunnels.create',
    ) as { result: { id: string; token: string } };
    expect(redactedCreate.result.token).toBe('[REDACTED]');
    expect(redactedCreate.result.id).toBe('tun456');

    const { getDb } = await import('@/server/database/client');
    const { apiRequestLogs } = await import('@/server/database/schema');
    const db = getDb();
    const leakedId = crypto.randomUUID();
    db.insert(apiRequestLogs)
      .values({
        id: leakedId,
        requestId: crypto.randomUUID(),
        provider: 'cloudflare',
        operation: 'tunnels.get_token',
        method: 'GET',
        baseUrl: 'https://api.cloudflare.com/client/v4',
        endpoint: '/accounts/a/cfd_tunnel/t/token',
        sanitizedRequestUrl: 'https://api.cloudflare.com/client/v4/accounts/a/cfd_tunnel/t/token',
        sanitizedResponseBody: JSON.stringify({ success: true, result: fakeToken }),
        status: 'success',
        source: 'web',
        startedAt: new Date().toISOString(),
      })
      .run();

    const scrubbed = scrubLeakedApiRequestLogs();
    expect(scrubbed).toBeGreaterThanOrEqual(1);
    const cleaned = db.select().from(apiRequestLogs).where(eq(apiRequestLogs.id, leakedId)).get();
    expect(cleaned?.sanitizedResponseBody).not.toContain(fakeToken);
    expect(cleaned?.sanitizedResponseBody).toContain('[REDACTED]');
  });

  it('validates origin-form request targets and IPv6 Host/Origin headers', () => {
    expect(validateOriginRequestTarget('/api/health?a=1')).toBe('/api/health?a=1');
    expect(validateOriginRequestTarget('http://169.254.169.254/latest/meta-data/')).toBeNull();
    expect(validateOriginRequestTarget('//evil.com/steal')).toBeNull();
    expect(validateOriginRequestTarget('/ok\\bad')).toBeNull();
    expect(validateOriginRequestTarget('/ok\r\nInjected: 1')).toBeNull();
    expect(validateOriginRequestTarget('/ok\0bad')).toBeNull();

    expect(isAllowedLocalHostHeader('[::1]:3080')).toBe(true);
    expect(isAllowedLocalHostHeader('127.0.0.1:3080')).toBe(true);
    expect(isAllowedLocalHostHeader('localhost:3080')).toBe(true);
    expect(isAllowedLocalHostHeader('connect.test:3080', ['connect.test'])).toBe(true);
    expect(isAllowedLocalHostHeader('evil.example.com:3080')).toBe(false);

    expect(isSafeRedirectOrigin('http://[::1]:3080', '[::1]:3080')).toBe(true);
    expect(isSafeRedirectOrigin('http://connect.test:3080', 'connect.test:3080', ['connect.test'])).toBe(true);
    expect(isSafeRedirectOrigin('https://attacker.example', '127.0.0.1:3080')).toBe(false);
  });

  it('consumes single-use recovery codes atomically', async () => {
    const { getDb } = await import('@/server/database/client');
    const { users } = await import('@/server/database/schema');
    const db = getDb();
    const userId = crypto.randomUUID();
    db.insert(users)
      .values({
        id: userId,
        fullName: 'Sec Test',
        email: `sec-${userId.slice(0, 6)}@example.local`,
        passwordHash: await hashPassword('StrongTestPass!123'),
      })
      .run();

    const codes = generateRecoveryCodes(userId, 2);
    expect(consumeRecoveryCode(userId, codes[0]!)).toBe(true);
    expect(consumeRecoveryCode(userId, codes[0]!)).toBe(false);
    expect(consumeRecoveryCode(userId, codes[1]!)).toBe(true);
  });

  it('enforces worker lease ownership and rejects stale workers', () => {
    const jobId = enqueueJob({ jobType: 'storage.retention_cleanup', maxAttempts: 2 });
    const claimed = claimNextJob('worker-owner-A', 30_000);
    expect(claimed).not.toBeNull();
    expect(claimed?.id).toBe(jobId);

    // Stale worker B cannot renew, fail, or complete job owned by worker A
    expect(renewJobLease(jobId, 'worker-stale-B', 30_000)).toBe(false);
    expect(completeJob(jobId, claimed!.attemptId, { forged: true }, 'worker-stale-B')).toBe(false);
    expect(failJob(jobId, claimed!.attemptId, 'stale failure', 'worker-stale-B')).toBe(false);

    // Actual owner A succeeds
    expect(renewJobLease(jobId, 'worker-owner-A', 30_000)).toBe(true);
    expect(completeJob(jobId, claimed!.attemptId, { ok: true }, 'worker-owner-A')).toBe(true);
  });

  it('only recovers stale pending API logs without clobbering active in-flight logs', async () => {
    const { getDb } = await import('@/server/database/client');
    const { apiRequestLogs } = await import('@/server/database/schema');
    const db = getDb();

    const activeId = crypto.randomUUID();
    const staleId = crypto.randomUUID();
    const staleTs = new Date(Date.now() - 10 * 60_000).toISOString();
    const freshTs = new Date().toISOString();

    db.insert(apiRequestLogs).values([
      {
        id: activeId,
        requestId: crypto.randomUUID(),
        provider: 'cloudflare',
        operation: 'zones.list',
        method: 'GET',
        baseUrl: 'https://api.cloudflare.com/client/v4',
        endpoint: '/zones',
        sanitizedRequestUrl: 'https://api.cloudflare.com/client/v4/zones',
        status: 'pending',
        source: 'web',
        startedAt: freshTs,
      },
      {
        id: staleId,
        requestId: crypto.randomUUID(),
        provider: 'cloudflare',
        operation: 'zones.list',
        method: 'GET',
        baseUrl: 'https://api.cloudflare.com/client/v4',
        endpoint: '/zones',
        sanitizedRequestUrl: 'https://api.cloudflare.com/client/v4/zones',
        status: 'pending',
        source: 'worker',
        startedAt: staleTs,
      },
    ]).run();

    const recovered = recoverInterruptedApiLogs(60_000);
    expect(recovered).toBeGreaterThanOrEqual(1);
    expect(db.select().from(apiRequestLogs).where(eq(apiRequestLogs.id, activeId)).get()?.status).toBe('pending');
    expect(db.select().from(apiRequestLogs).where(eq(apiRequestLogs.id, staleId)).get()?.status).toBe('interrupted');
  });

  it('rejects invalid/expired webhook signatures BEFORE forwarding and protects WebSocket upgrades', async () => {
    let forwardedHits = 0;
    const targetServer = http.createServer((req, res) => {
      forwardedHits += 1;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"received":true}');
    });
    await new Promise<void>((r) => targetServer.listen(0, '127.0.0.1', r));
    const targetPort = (targetServer.address() as net.AddressInfo).port;

    const { getDb } = await import('@/server/database/client');
    const {
      endpointProtectionRules,
      gatewayRoutes,
      webhookEndpoints,
      webhookForwardingRules,
    } = await import('@/server/database/schema');
    const db = getDb();

    const whId = crypto.randomUUID();
    const whSlug = `secwh_${crypto.randomBytes(4).toString('hex')}`;
    const secret = 'whsec_test_stripe_secret';
    db.insert(webhookEndpoints)
      .values({
        id: whId,
        slug: whSlug,
        name: 'Strict Stripe Hook',
        signatureProvider: 'stripe',
        signatureHeader: 'stripe-signature',
        encryptedSigningSecret: encryptSecret(secret, { aad: `webhook_endpoints:${whId}` }),
        enabled: true,
      })
      .run();
    db.insert(webhookForwardingRules)
      .values({
        id: crypto.randomUUID(),
        endpointId: whId,
        targetUrl: `http://127.0.0.1:${targetPort}/hook`,
        enabled: true,
      })
      .run();

    // Protected route requiring Basic auth for both HTTP and WebSocket upgrades
    db.insert(gatewayRoutes)
      .values({
        id: crypto.randomUUID(),
        publicHostname: 'ws-protected.local',
        pathPattern: '/',
        originUrl: `http://127.0.0.1:${targetPort}`,
        originProtocol: 'http',
        originHost: '127.0.0.1',
        originPort: targetPort,
        gatewayListener: '127.0.0.1:0',
        enabled: true,
        websocketEnabled: true,
        trafficLoggingEnabled: false,
      })
      .run();
    db.insert(endpointProtectionRules)
      .values({
        id: crypto.randomUUID(),
        publicHostname: 'ws-protected.local',
        protectionType: 'basic_auth',
        username: 'admin',
        passwordHash: await hashPassword('secretpass123'),
        enabled: true,
      })
      .run();

    const gw = createGatewayServer({ host: '127.0.0.1', port: 0, enableDbHeartbeat: false });
    await new Promise<void>((r) => gw.server.listen(0, '127.0.0.1', r));
    const gwPort = (gw.server.address() as net.AddressInfo).port;

    try {
      const payload = JSON.stringify({ event: 'invoice.paid' });

      // 1. Missing signature -> 401, ZERO forwarded hits
      const missingRes = await fetch(`http://127.0.0.1:${gwPort}/__hqx_webhook/${whSlug}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
      });
      expect(missingRes.status).toBe(401);
      expect(forwardedHits).toBe(0);

      // 2. Expired Stripe timestamp (>5m old) -> 401, ZERO forwarded hits
      const staleTs = Math.floor(Date.now() / 1000) - 600;
      const staleSig = crypto.createHmac('sha256', secret).update(`${staleTs}.${payload}`).digest('hex');
      const staleRes = await fetch(`http://127.0.0.1:${gwPort}/__hqx_webhook/${whSlug}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Stripe-Signature': `t=${staleTs},v1=${staleSig}`,
        },
        body: payload,
      });
      expect(staleRes.status).toBe(401);
      expect(forwardedHits).toBe(0);

      // 3. Valid fresh Stripe signature -> 200 and forwarded once!
      const freshTs = Math.floor(Date.now() / 1000);
      const freshSig = crypto.createHmac('sha256', secret).update(`${freshTs}.${payload}`).digest('hex');
      const validRes = await fetch(`http://127.0.0.1:${gwPort}/__hqx_webhook/${whSlug}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Stripe-Signature': `t=${freshTs},v1=${freshSig}`,
        },
        body: payload,
      });
      expect(validRes.status).toBe(200);
      expect(forwardedHits).toBe(1);

      // 4. Unauthenticated WebSocket upgrade -> 401 Unauthorized
      const wsStatusLine = await new Promise<string>((resolve) => {
        const sock = net.connect(gwPort, '127.0.0.1', () => {
          sock.write(
            'GET /socket HTTP/1.1\r\nHost: ws-protected.local\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n',
          );
        });
        let data = '';
        sock.on('data', (chunk) => {
          data += chunk.toString('utf8');
          sock.destroy();
          resolve(data.split('\r\n')[0] || '');
        });
        sock.on('close', () => resolve(data.split('\r\n')[0] || ''));
      });
      expect(wsStatusLine).toContain('401');

      // 5. Absolute-form request target override rejected with 400 Bad Request
      const overrideStatusLine = await new Promise<string>((resolve) => {
        const sock = net.connect(gwPort, '127.0.0.1', () => {
          sock.write(
            'GET http://169.254.169.254/latest/meta-data/ HTTP/1.1\r\nHost: ws-protected.local\r\nConnection: close\r\n\r\n',
          );
        });
        let data = '';
        sock.on('data', (chunk) => (data += chunk.toString('utf8')));
        sock.on('end', () => resolve(data.split('\r\n')[0] || ''));
      });
      expect(overrideStatusLine).toContain('400');
    } finally {
      await gw.close();
      await new Promise<void>((r) => targetServer.close(() => r()));
    }
  });

  it('prevents backup filename collisions and verifies SQLite integrity', async () => {
    const b1 = await createConsistentBackup({ name: 'same-name-test' });
    const b2 = await createConsistentBackup({ name: 'same-name-test' });
    expect(b1.filePath).not.toBe(b2.filePath);
    expect(fs.existsSync(b1.filePath)).toBe(true);
    expect(fs.existsSync(b2.filePath)).toBe(true);
  });
});
