import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createTheme, createUiContext } from '@/cli/ui';
import { findMigrationsFolder } from '@/server/database/migrate';
import {
  assertSafePurgeTarget,
  buildDetachedUninstallerScript,
  buildUninstallPlan,
} from '@/server/uninstall/manager';

describe('Uninstall safety & planning', () => {
  it('blocks purging filesystem root, home directory, npm global root, and non-Connect paths', () => {
    const root = path.parse(path.resolve('.')).root;
    expect(() => assertSafePurgeTarget(root)).toThrow(/root/i);
    expect(() => assertSafePurgeTarget(os.homedir())).toThrow(/home/i);
    expect(() => assertSafePurgeTarget('/tmp/custom-npm-root', '/tmp/custom-npm-root')).toThrow(/npm global root/i);
    expect(() => assertSafePurgeTarget(path.join(os.tmpdir(), 'my-random-app'))).toThrow(/Connect-owned/i);
  });

  it('allows purging a clearly Connect-owned data directory', () => {
    expect(() => assertSafePurgeTarget(path.join(os.tmpdir(), 'Connect'))).not.toThrow();
    expect(() => assertSafePurgeTarget(path.join(os.tmpdir(), 'hostqubix-connect-test'))).not.toThrow();
  });

  it('preserves local data directory by default in uninstall plan', () => {
    const plan = buildUninstallPlan({ customDataDir: path.join(os.tmpdir(), 'connect-plan-test') });
    expect(plan.purgeData).toBe(false);
    expect(plan.willPreserve.some((line) => line.includes('connect-plan-test'))).toBe(true);
    expect(plan.willRemove.some((line) => line.includes('connect-plan-test'))).toBe(false);
  });

  it('marks data directory for removal only when purgeData=true', () => {
    const plan = buildUninstallPlan({ purgeData: true, customDataDir: path.join(os.tmpdir(), 'connect-purge-test') });
    expect(plan.purgeData).toBe(true);
    expect(plan.willRemove.some((line) => line.includes('connect-purge-test'))).toBe(true);
  });

  it('generates a valid detached uninstaller script containing package name and log path', () => {
    const script = buildDetachedUninstallerScript({
      packageName: '@hostqubix/connect',
      dataDirToPurge: null,
      logPath: path.join(os.tmpdir(), 'connect-uninstall-test.log'),
    });
    expect(script).toContain('@hostqubix/connect');
    expect(script).toContain('uninstall');
    expect(script).toContain('const dataDir = "";');
    expect(script).toContain('if (dataDir && fs.existsSync(dataDir))');
  });
});

describe('CLI design system', () => {
  const prevNoColor = process.env.NO_COLOR;
  const prevTerm = process.env.TERM;

  afterEach(() => {
    if (prevNoColor === undefined) delete process.env.NO_COLOR;
    else process.env.NO_COLOR = prevNoColor;
    if (prevTerm === undefined) delete process.env.TERM;
    else process.env.TERM = prevTerm;
  });

  it('disables ANSI color when --json or --no-color or NO_COLOR is set', () => {
    expect(createUiContext({ json: true }).color).toBe(false);
    expect(createUiContext({ 'no-color': true }).color).toBe(false);
    process.env.NO_COLOR = '1';
    expect(createUiContext({}).color).toBe(false);
  });

  it('falls back to ASCII symbols when TERM=dumb', () => {
    process.env.TERM = 'dumb';
    const ctx = createUiContext({});
    expect(ctx.color).toBe(false);
    expect(ctx.unicode).toBe(false);
    const theme = createTheme({});
    expect(theme.okIcon()).toBe('[OK]');
    expect(theme.errIcon()).toBe('[FAIL]');
    expect(theme.banner('1.4.3')).toContain('+');
  });
});

describe('Migrations folder resolution', () => {
  it('locates drizzle/ migrations folder regardless of process.cwd()', () => {
    const origCwd = process.cwd();
    try {
      process.chdir(os.tmpdir());
      const folder = findMigrationsFolder();
      expect(path.basename(folder)).toBe('drizzle');
    } finally {
      process.chdir(origCwd);
    }
  });
});
