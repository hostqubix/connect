import { spawnSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { APP_VERSION } from '@/config/constants';
import { commandExists } from '@/server/platforms';
import { compareVersions, type ReleaseChannel } from '@/server/release/versioning';
import { isRuntimeRunning, stopRunningSupervisor } from '@/server/runtime/supervisor';
import { createConsistentBackup } from '@/server/storage/maintenance';
import { ensureAppDirectories, getAppPaths } from '@/server/storage/paths';

export type UpdatePolicy = 'disabled' | 'notify' | 'automatic';
export type UpdateChannel = ReleaseChannel;

export interface UpdateSettings {
  policy: UpdatePolicy;
  channel: UpdateChannel;
  lastCheckedAt: string | null;
  lastAvailableVersion: string | null;
}

export interface UpdateState {
  phase:
    | 'IDLE'
    | 'LOCKED'
    | 'BACKUP_CREATED'
    | 'STOPPED'
    | 'INSTALLING'
    | 'VERIFYING'
    | 'RESTARTING'
    | 'COMPLETED'
    | 'FAILED';
  fromVersion: string;
  targetVersion: string | null;
  channel: UpdateChannel;
  backupPath: string | null;
  wasRunning: boolean;
  startedAt: string;
  updatedAt: string;
  error: string | null;
}

const PACKAGE_NAME = '@hostqubix/connect';

export function getUpdateSettingsPath(customDataDir?: string): string {
  return path.join(getAppPaths(customDataDir).configDir, 'updates.json');
}

export function getUpdateStatePath(customDataDir?: string): string {
  return path.join(getAppPaths(customDataDir).updatesDir, 'state.json');
}

export function getUpdateLockPath(customDataDir?: string): string {
  return path.join(getAppPaths(customDataDir).updatesDir, 'update.lock');
}

export function loadUpdateSettings(customDataDir?: string): UpdateSettings {
  const filePath = getUpdateSettingsPath(customDataDir);
  const defaults: UpdateSettings = {
    policy: 'notify',
    channel: 'stable',
    lastCheckedAt: null,
    lastAvailableVersion: null,
  };
  if (!fs.existsSync(filePath)) return defaults;
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<UpdateSettings>;
    return {
      policy: parsed.policy === 'disabled' || parsed.policy === 'automatic' ? parsed.policy : 'notify',
      channel:
        parsed.channel === 'alpha' || parsed.channel === 'beta' || parsed.channel === 'rc'
          ? parsed.channel
          : 'stable',
      lastCheckedAt: parsed.lastCheckedAt ?? null,
      lastAvailableVersion: parsed.lastAvailableVersion ?? null,
    };
  } catch {
    return defaults;
  }
}

export function saveUpdateSettings(settings: UpdateSettings, customDataDir?: string): void {
  const paths = ensureAppDirectories(customDataDir);
  const filePath = path.join(paths.configDir, 'updates.json');
  fs.writeFileSync(filePath, JSON.stringify(settings, null, 2), { mode: 0o600 });
}

export function readUpdateState(customDataDir?: string): UpdateState | null {
  const filePath = getUpdateStatePath(customDataDir);
  if (!fs.existsSync(filePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8')) as UpdateState;
  } catch {
    return null;
  }
}

export function writeUpdateState(state: UpdateState, customDataDir?: string): void {
  const paths = ensureAppDirectories(customDataDir);
  const filePath = path.join(paths.updatesDir, 'state.json');
  fs.writeFileSync(filePath, JSON.stringify(state, null, 2), { mode: 0o600 });
}

export function detectInstallMethod(): 'global-npm' | 'source-checkout' | 'unknown' {
  const cwd = process.cwd();
  if (fs.existsSync(path.join(cwd, '.git')) && fs.existsSync(path.join(cwd, 'src', 'cli', 'index.ts'))) {
    return 'source-checkout';
  }
  const npmRoot = spawnSync('npm', ['root', '-g'], { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] });
  if (npmRoot.status === 0 && npmRoot.stdout?.trim()) {
    const pkgDir = path.join(npmRoot.stdout.trim(), '@hostqubix', 'connect');
    if (fs.existsSync(pkgDir)) return 'global-npm';
  }
  return 'unknown';
}

export async function checkForUpdates(options: {
  channel?: UpdateChannel;
  registryUrl?: string;
  customDataDir?: string;
} = {}): Promise<{
  currentVersion: string;
  channel: UpdateChannel;
  distTag: string;
  latestVersion: string | null;
  updateAvailable: boolean;
  installMethod: string;
  published: boolean;
  message: string;
}> {
  const settings = loadUpdateSettings(options.customDataDir);
  const channel = options.channel ?? settings.channel;
  const distTag = channel === 'stable' ? 'latest' : channel;
  const registry = (options.registryUrl || process.env.NPM_CONFIG_REGISTRY || 'https://registry.npmjs.org').replace(
    /\/+$/,
    '',
  );
  const installMethod = detectInstallMethod();

  try {
    const res = await fetch(`${registry}/${encodeURIComponent(PACKAGE_NAME)}`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(8000),
    });

    if (res.status === 404) {
      return {
        currentVersion: APP_VERSION,
        channel,
        distTag,
        latestVersion: null,
        updateAvailable: false,
        installMethod,
        published: false,
        message: `Package ${PACKAGE_NAME} is not yet published to ${registry}.`,
      };
    }

    if (!res.ok) {
      return {
        currentVersion: APP_VERSION,
        channel,
        distTag,
        latestVersion: null,
        updateAvailable: false,
        installMethod,
        published: false,
        message: `Registry responded with HTTP ${res.status}.`,
      };
    }

    const data = (await res.json()) as { 'dist-tags'?: Record<string, string> };
    const latestVersion = data['dist-tags']?.[distTag] ?? null;
    if (!latestVersion) {
      return {
        currentVersion: APP_VERSION,
        channel,
        distTag,
        latestVersion: null,
        updateAvailable: false,
        installMethod,
        published: true,
        message: `No version found for dist-tag "${distTag}".`,
      };
    }

    const cmp = compareVersions(APP_VERSION, latestVersion);
    const updateAvailable = cmp < 0;

    saveUpdateSettings(
      {
        ...settings,
        lastCheckedAt: new Date().toISOString(),
        lastAvailableVersion: latestVersion,
      },
      options.customDataDir,
    );

    return {
      currentVersion: APP_VERSION,
      channel,
      distTag,
      latestVersion,
      updateAvailable,
      installMethod,
      published: true,
      message: updateAvailable
        ? `Update available: ${APP_VERSION} -> ${latestVersion} (${channel})`
        : `You are up to date (${APP_VERSION}, channel: ${channel}).`,
    };
  } catch (err) {
    return {
      currentVersion: APP_VERSION,
      channel,
      distTag,
      latestVersion: null,
      updateAvailable: false,
      installMethod,
      published: false,
      message: `Unable to reach npm registry: ${(err as Error).message}`,
    };
  }
}

export function buildDetachedUpdaterScript(params: {
  targetVersion: string;
  dataDir: string;
  restartAfter: boolean;
  cliEntrypoint: string;
}): string {
  const statePath = path.join(params.dataDir, 'updates', 'state.json');
  const lockPath = path.join(params.dataDir, 'updates', 'update.lock');
  return `
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const statePath = ${JSON.stringify(statePath)};
const lockPath = ${JSON.stringify(lockPath)};
const target = ${JSON.stringify(`${PACKAGE_NAME}@${params.targetVersion}`)};
function updateState(patch) {
  let cur = {};
  try { cur = JSON.parse(fs.readFileSync(statePath, 'utf8')); } catch {}
  const next = { ...cur, ...patch, updatedAt: new Date().toISOString() };
  fs.writeFileSync(statePath, JSON.stringify(next, null, 2));
}
try {
  updateState({ phase: 'INSTALLING' });
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const res = spawnSync(npmCmd, ['install', '-g', target], { encoding: 'utf8', timeout: 180000 });
  if (res.status !== 0) {
    updateState({ phase: 'FAILED', error: (res.stderr || res.stdout || 'npm install failed').trim() });
    process.exit(1);
  }
  updateState({ phase: 'VERIFYING' });
  const ver = spawnSync('connect', ['--version'], { encoding: 'utf8', timeout: 10000 });
  if (ver.status !== 0) {
    updateState({ phase: 'FAILED', error: 'Post-update verification failed: connect --version returned non-zero.' });
    process.exit(1);
  }
  if (${JSON.stringify(params.restartAfter)}) {
    updateState({ phase: 'RESTARTING' });
    spawnSync('connect', ['start', '--background', '--no-browser'], { stdio: 'ignore', timeout: 30000 });
  }
  updateState({ phase: 'COMPLETED', error: null });
} catch (err) {
  updateState({ phase: 'FAILED', error: err.message });
} finally {
  try { fs.rmSync(lockPath, { force: true }); } catch {}
}
`;
}

export async function performUpdate(options: {
  targetVersion?: string;
  channel?: UpdateChannel;
  dryRun?: boolean;
  customDataDir?: string;
}): Promise<{ ok: boolean; message: string; state?: UpdateState }> {
  const paths = ensureAppDirectories(options.customDataDir);
  const channel = options.channel ?? loadUpdateSettings(paths.root).channel;
  const check = await checkForUpdates({ channel, customDataDir: paths.root });
  const targetVersion = options.targetVersion || check.latestVersion;

  if (!targetVersion) {
    return { ok: false, message: check.message };
  }

  if (compareVersions(targetVersion, APP_VERSION) < 0) {
    return {
      ok: false,
      message: `Refusing blind downgrade from ${APP_VERSION} to ${targetVersion}.`,
    };
  }

  if (compareVersions(targetVersion, APP_VERSION) === 0 && !options.dryRun) {
    return { ok: true, message: `Already running ${APP_VERSION}.` };
  }

  if (options.dryRun) {
    return {
      ok: true,
      message: `[Dry run] Would update ${PACKAGE_NAME} from ${APP_VERSION} to ${targetVersion} (channel: ${channel}, method: ${check.installMethod}).`,
    };
  }

  const lockPath = getUpdateLockPath(paths.root);
  if (fs.existsSync(lockPath)) {
    return { ok: false, message: `Another update appears to be in progress (${lockPath}). Run \`connect update doctor\`.` };
  }

  fs.writeFileSync(lockPath, `${process.pid}\n`, { mode: 0o600 });

  const backup = await createConsistentBackup({ name: `pre-update-${APP_VERSION}-to-${targetVersion}` });
  const runtime = isRuntimeRunning(paths.root);

  const state: UpdateState = {
    phase: 'BACKUP_CREATED',
    fromVersion: APP_VERSION,
    targetVersion,
    channel,
    backupPath: backup.filePath,
    wasRunning: runtime.running,
    startedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    error: null,
  };
  writeUpdateState(state, paths.root);

  if (runtime.running) {
    await stopRunningSupervisor({ dataDir: paths.root, timeoutMs: 15_000 });
    state.phase = 'STOPPED';
    writeUpdateState(state, paths.root);
  }

  const updaterScriptPath = path.join(paths.updatesDir, 'updater.cjs');
  const script = buildDetachedUpdaterScript({
    targetVersion,
    dataDir: paths.root,
    restartAfter: runtime.running,
    cliEntrypoint: path.resolve(process.cwd(), 'dist', 'cli', 'index.js'),
  });
  fs.writeFileSync(updaterScriptPath, script, { mode: 0o600 });

  const child = spawn(process.execPath, [updaterScriptPath], {
    detached: true,
    stdio: 'ignore',
    shell: false,
  });
  child.unref();

  return {
    ok: true,
    state,
    message: `Backup created (${backup.filePath}). Detached Node.js updater launched for ${PACKAGE_NAME}@${targetVersion}. Check \`connect update status\`.`,
  };
}

export function runUpdateDoctor(customDataDir?: string): Array<{
  check: string;
  status: 'PASS' | 'WARNING' | 'ERROR' | 'SKIPPED';
  message: string;
}> {
  const paths = getAppPaths(customDataDir);
  const lockExists = fs.existsSync(getUpdateLockPath(paths.root));
  const state = readUpdateState(paths.root);
  const settings = loadUpdateSettings(paths.root);
  return [
    {
      check: 'npm-binary',
      status: commandExists('npm') ? 'PASS' : 'ERROR',
      message: commandExists('npm') ? 'npm executable is available.' : 'npm executable not found.',
    },
    {
      check: 'update-policy',
      status: 'PASS',
      message: `Policy: ${settings.policy}, Channel: ${settings.channel}`,
    },
    {
      check: 'update-lock',
      status: lockExists ? 'WARNING' : 'PASS',
      message: lockExists
        ? `Update lock file present at ${getUpdateLockPath(paths.root)}.`
        : 'No active update lock.',
    },
    {
      check: 'last-update-state',
      status: state?.phase === 'FAILED' ? 'ERROR' : 'PASS',
      message: state ? `Last state: ${state.phase} (${state.fromVersion} -> ${state.targetVersion ?? 'n/a'})` : 'No previous update recorded.',
    },
  ];
}
