import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cloudflarePaginatedGet, cloudflareRequest } from '@/server/cloudflare/client';
import { clearKeyCache } from '@/server/encryption/key-store';
import { createGatewayServer } from '@/server/gateway/proxy';
import { ensureAppDirectories } from '@/server/storage/paths';

let tmpDir: string;

beforeAll(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'connect-v140-'));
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

describe('v1.4.0 Security & Reliability Improvements', () => {
  it('fails closed on incomplete, malformed, or unknown gateway protection rules', async () => {
    const origin = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end('SENSITIVE_ORIGIN_REACHED');
    });
    await new Promise<void>((r) => origin.listen(0, '127.0.0.1', r));
    const originPort = (origin.address() as net.AddressInfo).port;

    const { getDb } = await import('@/server/database/client');
    const { endpointProtectionRules, gatewayRoutes } = await import('@/server/database/schema');
    const db = getDb();

    const cases = [
      { host: 'missing-basic.local', type: 'basic_auth', expected: 500, extra: { username: null, passwordHash: null } },
      { host: 'empty-allow.local', type: 'ip_allowlist', expected: 403, extra: { ipAllowlistJson: '[]' } },
      { host: 'bad-allow.local', type: 'ip_allowlist', expected: 500, extra: { ipAllowlistJson: '{not-json' } },
      { host: 'zero-rate.local', type: 'rate_limit', expected: 500, extra: { rateLimitPerMinute: 0 } },
      { host: 'unknown-rule.local', type: 'custom_magic', expected: 403, extra: {} },
    ];

    for (const c of cases) {
      db.insert(gatewayRoutes)
        .values({
          id: crypto.randomUUID(),
          publicHostname: c.host,
          pathPattern: '/',
          originUrl: `http://127.0.0.1:${originPort}`,
          originProtocol: 'http',
          originHost: '127.0.0.1',
          originPort,
          gatewayListener: '127.0.0.1:0',
          enabled: true,
          trafficLoggingEnabled: false,
        })
        .run();
      db.insert(endpointProtectionRules)
        .values({
          id: crypto.randomUUID(),
          publicHostname: c.host,
          protectionType: c.type,
          enabled: true,
          ...c.extra,
        })
        .run();
    }

    const gw = createGatewayServer({ host: '127.0.0.1', port: 0, enableDbHeartbeat: false });
    await new Promise<void>((r) => gw.server.listen(0, '127.0.0.1', r));
    const gwPort = (gw.server.address() as net.AddressInfo).port;

    try {
      for (const c of cases) {
        const res = await new Promise<{ status: number; body: string }>((resolve) => {
          const req = http.request(
            {
              host: '127.0.0.1',
              port: gwPort,
              path: '/secret',
              headers: { Host: c.host },
            },
            (r) => {
              let body = '';
              r.on('data', (chunk) => (body += chunk.toString('utf8')));
              r.on('end', () => resolve({ status: r.statusCode ?? 0, body }));
            },
          );
          req.end();
        });
        expect(res.status, `${c.host} should fail closed`).toBe(c.expected);
        expect(res.body).not.toContain('SENSITIVE_ORIGIN_REACHED');
      }
    } finally {
      await gw.close();
      await new Promise<void>((r) => origin.close(() => r()));
    }
  });

  it('rejects malformed or non-array Cloudflare API responses instead of treating them as empty success', async () => {
    const mockCf = http.createServer((req, res) => {
      if (req.url?.includes('/bad-json')) {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end('<html>truncated upstream</html>');
        return;
      }
      if (req.url?.includes('/non-array')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, errors: [], messages: [], result: { unexpected: true } }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((r) => mockCf.listen(0, '127.0.0.1', r));
    const cfPort = (mockCf.address() as net.AddressInfo).port;
    const baseUrlOverride = `http://127.0.0.1:${cfPort}`;

    try {
      await expect(
        cloudflareRequest({
          bearerTokenOverride: 'test_token_1234567890',
          operation: 'test.malformed',
          endpoint: '/bad-json',
          baseUrlOverride,
          maxRetries: 0,
        }),
      ).rejects.toMatchObject({ code: 'MALFORMED_RESPONSE' });

      await expect(
        cloudflarePaginatedGet({
          bearerTokenOverride: 'test_token_1234567890',
          operation: 'test.non_array',
          endpoint: '/non-array',
          baseUrlOverride,
          maxRetries: 0,
        }),
      ).rejects.toMatchObject({ code: 'INVALID_LIST_RESPONSE' });
    } finally {
      await new Promise<void>((r) => mockCf.close(() => r()));
    }
  });
});
