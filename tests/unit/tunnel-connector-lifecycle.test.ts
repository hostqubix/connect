import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import {
  findRunningConnectorPids,
  getConnectorLogPath,
  getConnectorLogTail,
  reconcileConnectorStates,
  removeManagedConnectorTokenFile,
  startManagedConnector,
  stopManagedConnector,
} from '@/server/cloudflared/manager';
import { CloudflareApiError } from '@/server/cloudflare/client';
import { formatActionableCloudflareError } from '@/server/cloudflare/errors';
import { clearKeyCache } from '@/server/encryption/key-store';
import { ensureAppDirectories, writeProtectedFile } from '@/server/storage/paths';

let tmpDir: string;
let connId: string;
let accountId: string;
let tunnelId: string;

beforeAll(async () => {
  // Include spaces in the temp directory path to mirror macOS Application Support paths
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'connect tunnel test '));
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

  const {
    cloudflareAccounts,
    cloudflareConnections,
    cloudflareTunnels,
  } = await import('@/server/database/schema');

  connId = crypto.randomUUID();
  accountId = crypto.randomUUID();
  tunnelId = crypto.randomUUID();

  inst.db.insert(cloudflareConnections).values({
    id: connId,
    label: 'Lifecycle Test',
    authMethod: 'api_token',
    status: 'active',
  }).run();
  inst.db.insert(cloudflareAccounts).values({
    id: accountId,
    connectionId: connId,
    remoteAccountId: 'acct-test',
    name: 'Test Account',
  }).run();
  inst.db.insert(cloudflareTunnels).values({
    id: tunnelId,
    connectionId: connId,
    accountId,
    remoteTunnelId: 'rem-tunnel-test',
    name: 'test-tunnel',
    status: 'inactive',
    configSrc: 'cloudflare',
  }).run();
});

afterAll(async () => {
  const { closeDatabase } = await import('@/server/database/client');
  closeDatabase();
  clearKeyCache();
  delete process.env.CONNECT_DATA_DIR;
  delete process.env.HOSTQUBIX_DB_PATH;
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('Managed cloudflared connector lifecycle', () => {
  it('sanitizes connector log paths and handles spaces in data directory', () => {
    const logPath = getConnectorLogPath('../../etc/passwd');
    expect(logPath.startsWith(path.join(tmpDir, 'logs'))).toBe(true);
    expect(logPath).not.toContain('..');
    expect(getConnectorLogTail('nonexistent-connector')).toBeNull();
  });

  it('removes protected token files cleanly', () => {
    const key = 'connect-clean-123';
    const tokenPath = path.join(tmpDir, 'connectors', `${key}.token`);
    writeProtectedFile(tokenPath, 'dummy-token');
    expect(fs.existsSync(tokenPath)).toBe(true);
    removeManagedConnectorTokenFile(key);
    expect(fs.existsSync(tokenPath)).toBe(false);
    // Idempotent when file is already gone
    expect(() => removeManagedConnectorTokenFile(key)).not.toThrow();
  });

  it('reconciles dead running connectors and surfaces last error from log tail', async () => {
    const { getDb } = await import('@/server/database/client');
    const { cloudflaredServices } = await import('@/server/database/schema');
    const db = getDb();

    const crashedSvcId = crypto.randomUUID();
    const crashedKey = 'connect-crash-01';
    db.insert(cloudflaredServices).values({
      id: crashedSvcId,
      connectorKey: crashedKey,
      tunnelId,
      pid: 999999, // dead PID
      status: 'running',
      serviceManager: 'child_process',
    }).run();

    const logFile = getConnectorLogPath(crashedKey);
    fs.writeFileSync(
      logFile,
      '2027-01-01T00:00:00Z INF Starting tunnel\n2027-01-01T00:00:01Z ERR failed to parse token: invalid jwt\n',
    );

    const updated = reconcileConnectorStates();
    expect(updated).toBeGreaterThanOrEqual(1);

    const row = db.select().from(cloudflaredServices).where(eq(cloudflaredServices.id, crashedSvcId)).get();
    expect(row?.status).toBe('crashed');
    expect(row?.pid).toBeNull();
    expect(row?.lastError).toMatch(/invalid jwt/i);

    const tail = getConnectorLogTail(crashedKey);
    expect(tail).toContain('Starting tunnel');
    expect(tail).toContain('invalid jwt');
  });

  it('records clean stopped status when dead connector log has no error', async () => {
    const { getDb } = await import('@/server/database/client');
    const { cloudflaredServices } = await import('@/server/database/schema');
    const db = getDb();

    const cleanSvcId = crypto.randomUUID();
    const cleanKey = 'connect-clean-stop';
    db.insert(cloudflaredServices).values({
      id: cleanSvcId,
      connectorKey: cleanKey,
      tunnelId,
      pid: 999998,
      status: 'running',
      serviceManager: 'child_process',
    }).run();

    const logFile = getConnectorLogPath(cleanKey);
    fs.writeFileSync(logFile, '2027-01-01T00:00:00Z INF Initiating graceful shutdown\n');

    reconcileConnectorStates();
    const row = db.select().from(cloudflaredServices).where(eq(cloudflaredServices.id, cleanSvcId)).get();
    expect(row?.status).toBe('stopped');
    expect(row?.pid).toBeNull();
  });

  it('rejects starting a connector when token is missing and records lastError', async () => {
    const { getDb } = await import('@/server/database/client');
    const { cloudflaredServices } = await import('@/server/database/schema');
    const db = getDb();

    const noTokSvcId = crypto.randomUUID();
    db.insert(cloudflaredServices).values({
      id: noTokSvcId,
      connectorKey: 'connect-no-token',
      tunnelId,
      status: 'stopped',
      serviceManager: 'child_process',
    }).run();

    expect(() => startManagedConnector('missing-id')).toThrow(/not found/i);
    // If cloudflared isn't detected inside sandbox it may throw "not installed" first;
    // either way it must throw an actionable error and persist lastError.
    expect(() => startManagedConnector(noTokSvcId)).toThrow();
    const row = db.select().from(cloudflaredServices).where(eq(cloudflaredServices.id, noTokSvcId)).get();
    expect(row?.lastError).toBeTruthy();
    expect(row?.status).toBe('stopped');

    // stopManagedConnector is safe when already stopped
    expect(() => stopManagedConnector(noTokSvcId)).not.toThrow();
  });

  it('returns empty PIDs for nonexistent connector and formats CF_1022 accurately', () => {
    expect(findRunningConnectorPids('nonexistent-connector-key-xyz')).toEqual([]);

    const err = new CloudflareApiError(
      'This tunnel has active connections. Please stop all cloudflared replicas.',
      'CF_1022',
      400,
      [{ code: 1022, message: 'This tunnel has active connections.' }],
    );
    const formatted = formatActionableCloudflareError(err, {
      operation: 'tunnels.delete',
      accountName: 'Test Account',
    });
    expect(formatted.cloudflareCode).toBe('CF_1022');
    expect(formatted.recommendedAction).toMatch(/active cloudflared connector/i);
    expect(formatted.recommendedAction).not.toMatch(/verify your connection credentials/i);
  });
});
