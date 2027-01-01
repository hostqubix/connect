import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { APP_VERSION } from '@/config/constants';
import { getInstalledVersion, resolvePackageMetadata } from '@/config/version';
import { checkVersionConsistency } from '@/server/release/manager';
import {
  buildDetachedUpdaterScript,
  checkForUpdates,
  isUpdateLockStale,
  clearStaleUpdateLock,
  getUpdateLockPath,
  performUpdate,
} from '@/server/updates/manager';

describe('Centralized Version Resolution', () => {
  it('resolves authoritative version from package.json regardless of cwd', () => {
    const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../package.json'), 'utf8')) as {
      name: string;
      version: string;
    };
    const origCwd = process.cwd();
    process.chdir(os.tmpdir());
    try {
      const meta = resolvePackageMetadata();
      expect(meta.name).toBe('@hostqubix/connect');
      expect(meta.version).toBe(pkg.version);
      expect(APP_VERSION).toBe(pkg.version);
      expect(getInstalledVersion()).toBe(pkg.version);
    } finally {
      process.chdir(origCwd);
    }
  });

  it('rejects directories with missing or mismatched package identity', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'connect-ver-invalid-'));
    try {
      fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ name: 'wrong-pkg', version: '9.9.9' }));
      expect(() => resolvePackageMetadata(tmp)).toThrow(/Unable to locate valid @hostqubix\/connect/i);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('resolves versions cleanly inside paths containing spaces and Unicode characters', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'connect espace é '));
    try {
      fs.writeFileSync(
        path.join(tmp, 'package.json'),
        JSON.stringify({ name: '@hostqubix/connect', version: '1.4.2' }),
      );
      const sub = path.join(tmp, 'dist', 'cli');
      fs.mkdirSync(sub, { recursive: true });
      expect(getInstalledVersion(sub)).toBe('1.4.2');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('verifies constants.ts uses dynamic version resolution (no hardcoded regression)', () => {
    const report = checkVersionConsistency(process.cwd());
    const constEntry = report.reports.find((r) => r.source === 'src/config/constants.ts');
    expect(constEntry?.status).toBe('match');
    expect(constEntry?.note).toContain('getInstalledVersion');
  });
});

describe('Self-Updater Strict Verification & Lock Recovery', () => {
  it('embeds strict version comparison and exact installed CLI execution in detached updater', () => {
    const script = buildDetachedUpdaterScript({
      targetVersion: '1.4.2',
      dataDir: '/tmp/connect-data',
      restartAfter: false,
      cliEntrypoint: '/opt/connect/dist/cli/index.js',
      nodeExecutable: '/usr/local/bin/node',
    });
    expect(script).toContain('actualCliVersion !== expectedVersion');
    expect(script).toContain('packageIdentityOk');
    expect(script).toContain('packageJsonVersion !== expectedVersion');
    expect(script).toContain('Version verification failed: expected');
    expect(script).toContain('shadowedWarning');
  });

  it('never reports up to date when registry is unreachable', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'connect-upd-offline-'));
    try {
      const check = await checkForUpdates({
        registryUrl: 'http://127.0.0.1:1',
        timeoutMs: 800,
        customDataDir: tmp,
      });
      expect(check.checkedLive).toBe(false);
      expect(check.updateAvailable).toBe(false);
      expect(check.message).toMatch(/Unable to reach npm registry/i);

      const res = await performUpdate({
        registryUrl: 'http://127.0.0.1:1',
        customDataDir: tmp,
      });
      expect(res.ok).toBe(false);
      expect(res.upToDate).toBeUndefined();
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('detects and clears stale update locks left by crashed processes', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'connect-upd-lock-'));
    try {
      const lockPath = getUpdateLockPath(tmp);
      fs.mkdirSync(path.dirname(lockPath), { recursive: true });
      fs.writeFileSync(lockPath, '9999999\n');
      const status = isUpdateLockStale(tmp);
      expect(status.locked).toBe(true);
      expect(status.stale).toBe(true);
      expect(clearStaleUpdateLock(tmp)).toBe(true);
      expect(isUpdateLockStale(tmp).locked).toBe(false);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
