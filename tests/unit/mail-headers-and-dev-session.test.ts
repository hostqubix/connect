import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { collectRuntimeSnapshot } from '@/cli/tui/services/runtime-client';
import { CLEAR_CATEGORIES, getClearCategoriesOverview } from '@/server/storage/clear';
import { ensureAppDirectories } from '@/server/storage/paths';

describe('RFC 5987 Unicode Content-Disposition header safety', () => {
  it('encodes em-dashes and emojis cleanly without throwing ByteString TypeError', () => {
    const filenames = [
      'Connect Mail Test — Multipart + Inline Asset.eml',
      '日本語テスト-invoice-🚀.pdf',
      'plain-report.txt',
      'quoted"name\\test.csv',
    ];
    for (const name of filenames) {
      const asciiName = name.replace(/[^\x20-\x7E]/g, '_').replace(/["\r\n\\]/g, '_');
      const utf8Name = encodeURIComponent(name);
      const header = `attachment; filename="${asciiName}"; filename*=UTF-8''${utf8Name}`;
      expect(() => new Response('ok', { headers: { 'Content-Disposition': header } })).not.toThrow();
      const res = new Response('ok', { headers: { 'Content-Disposition': header } });
      expect(res.headers.get('content-disposition')).toContain(`filename*=UTF-8''${utf8Name}`);
    }
  });
});

describe('TUI dev-session tracking & stale PID rejection', () => {
  it('reads live dev-session.json PIDs and ignores dead/stale sessions', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'connect-dev-sess-'));
    try {
      const paths = ensureAppDirectories(dir);
      const sessPath = path.join(paths.runtimeDir, 'dev-session.json');

      // Write live dev-session using current test process PID
      fs.writeFileSync(
        sessPath,
        JSON.stringify({
          mode: 'dev',
          launcherPid: process.pid,
          startedAt: new Date(Date.now() - 5000).toISOString(),
          host: '127.0.0.1',
          webPort: 39981,
          gatewayPort: 39982,
          mailPort: 39983,
          mailEnabled: true,
          pids: { web: process.pid, worker: null, gateway: null, mail: null },
        }),
      );
      const liveSnap = await collectRuntimeSnapshot('dev', dir);
      expect(liveSnap.supervisorRunning).toBe(true);
      expect(liveSnap.supervisorPid).toBe(process.pid);
      expect(liveSnap.processes.find((p) => p.key === 'web')?.status).toBe('running');
      expect(liveSnap.processes.find((p) => p.key === 'worker')?.uptime).toBeNull();

      // Replace with dead PID — must NOT report running or stale uptime
      fs.writeFileSync(
        sessPath,
        JSON.stringify({
          mode: 'dev',
          launcherPid: 99999999,
          startedAt: new Date(Date.now() - 60_000_000).toISOString(),
          host: '127.0.0.1',
          webPort: 39981,
          gatewayPort: 39982,
          mailPort: 39983,
          mailEnabled: true,
          pids: { web: 99999999 },
        }),
      );
      const deadSnap = await collectRuntimeSnapshot('dev', dir);
      expect(deadSnap.supervisorRunning).toBe(false);
      expect(deadSnap.processes.every((p) => p.uptime === null)).toBe(true);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('Clear categories safety defaults', () => {
  it('keeps audit_logs unchecked by default and exposes all 10 categories', () => {
    expect(CLEAR_CATEGORIES.length).toBe(10);
    expect(CLEAR_CATEGORIES.find((c) => c.id === 'audit_logs')?.defaultSelected).toBe(false);
    expect(CLEAR_CATEGORIES.find((c) => c.id === 'logs')?.defaultSelected).toBe(true);
    expect(CLEAR_CATEGORIES.find((c) => c.id === 'mail')?.defaultSelected).toBe(true);
    expect(getClearCategoriesOverview().length).toBe(10);
  });
});
