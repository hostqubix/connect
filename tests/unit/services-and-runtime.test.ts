import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  generateLinuxSystemdUnit,
  generateMacOsLaunchdPlist,
  generateWindowsServiceWinSwXml,
  generateWindowsTaskXml,
} from '@/server/services';
import {
  acquireRuntimeLock,
  calculateBackoffMs,
  releaseRuntimeLock,
} from '@/server/runtime/supervisor';
import { buildDetachedUpdaterScript } from '@/server/updates/manager';

describe('Native Service Config Generators & Runtime Supervisor', () => {
  const sampleOpts = {
    scope: 'user' as const,
    nodeExecutable: '/usr/local/bin/node',
    cliEntrypoint: '/opt/HostQubix Connect/dist/cli/index.js',
    dataDir: '/Users/dev user/Library/Application Support/Connect',
    workingDirectory: '/opt/HostQubix Connect',
  };

  it('generates escaped macOS launchd plist with spaces in paths', () => {
    const plist = generateMacOsLaunchdPlist({ ...sampleOpts, runAtLoad: true });
    expect(plist).toContain('<string>com.hostqubix.connect</string>');
    expect(plist).toContain('<string>/opt/HostQubix Connect/dist/cli/index.js</string>');
    expect(plist).toContain('<key>RunAtLoad</key>');
    expect(plist).toContain('<true/>');
    expect(plist).toContain('<key>ThrottleInterval</key>');
  });

  it('generates Linux systemd unit with control-group cleanup and quoting', () => {
    const unit = generateLinuxSystemdUnit(sampleOpts);
    expect(unit).toContain('ExecStart=/usr/local/bin/node "/opt/HostQubix Connect/dist/cli/index.js" runtime run');
    expect(unit).toContain('KillMode=control-group');
    expect(unit).toContain('WantedBy=default.target');
  });

  it('generates Windows Task Scheduler and WinSW XML descriptors', () => {
    const task = generateWindowsTaskXml({ ...sampleOpts, enabled: true });
    expect(task).toContain('<LogonTrigger>');
    expect(task).toContain('<MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>');

    const winsw = generateWindowsServiceWinSwXml(sampleOpts);
    expect(winsw).toContain('<id>HostQubixConnect</id>');
    expect(winsw).toContain('<startmode>AutomaticDelayedStart</startmode>');
  });

  it('acquires and releases single-instance runtime lock safely', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'connect-lock-test-'));
    try {
      const first = acquireRuntimeLock(tmp);
      expect(first.acquired).toBe(true);
      releaseRuntimeLock(tmp);
      expect(fs.existsSync(path.join(tmp, 'runtime', 'app.lock'))).toBe(false);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('computes bounded exponential backoff with jitter', () => {
    const d0 = calculateBackoffMs(0, 1000, 10_000);
    const d5 = calculateBackoffMs(5, 1000, 10_000);
    expect(d0).toBeGreaterThanOrEqual(1000);
    expect(d5).toBeLessThanOrEqual(10_000);
  });

  it('builds detached Node.js updater script referencing state/lock paths outside install dir', () => {
    const script = buildDetachedUpdaterScript({
      targetVersion: '1.4.1',
      dataDir: '/tmp/connect-data',
      restartAfter: true,
      cliEntrypoint: '/opt/connect/dist/cli/index.js',
    });
    expect(script).toContain('@hostqubix/connect@1.4.1');
    expect(script).toContain(JSON.stringify(path.join('/tmp/connect-data', 'updates', 'state.json')));
    expect(script).toContain('INSTALLING');
    expect(script).toContain('COMPLETED');
  });
});
