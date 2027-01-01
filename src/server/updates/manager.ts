import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { getInstalledPackageRoot, getInstalledVersion, EXPECTED_PACKAGE_NAME } from '@/config/version';
import { commandExists, isPidAlive } from '@/server/platforms';
import { compareVersions, type ReleaseChannel } from '@/server/release/versioning';
import { isRuntimeRunning, stopRunningSupervisor } from '@/server/runtime/supervisor';
import { createConsistentBackup } from '@/server/storage/maintenance';
import { ensureAppDirectories, getAppPaths } from '@/server/storage/paths';

export type UpdatePolicy = 'disabled' | 'notify' | 'automatic';
export type UpdateChannel = ReleaseChannel;

export type UpdatePhase =
  | 'IDLE'
  | 'CHECKING'
  | 'AVAILABLE'
  | 'DOWNLOADING'
  | 'VALIDATING'
  | 'BACKING_UP'
  | 'STOPPING'
  | 'INSTALLING'
  | 'MIGRATING'
  | 'VERIFYING'
  | 'STARTING'
  | 'COMPLETED'
  | 'FAILED'
  | 'INTERRUPTED'
  | 'ROLLING_BACK'
  | 'ROLLED_BACK'
  | 'CANCELLED';

export interface UpdateSettings {
  policy: UpdatePolicy;
  channel: UpdateChannel;
  lastCheckedAt: string | null;
  lastAvailableVersion: string | null;
  backupRetentionCount: number;
}

export interface UpdateVerificationDetails {
  packageIdentityOk: boolean;
  packageJsonVersion: string | null;
  cliVersion: string | null;
  cliEntrypoint: string | null;
  installPath: string | null;
  runtimeRestarted: boolean;
  shadowedWarning: string | null;
}

export interface UpdateState {
  updateId: string;
  phase: UpdatePhase;
  progressPercent: number;
  fromVersion: string;
  targetVersion: string | null;
  installedVersion: string | null;
  channel: UpdateChannel;
  backupPath: string | null;
  updaterPid: number | null;
  installPath: string | null;
  wasRunning: boolean;
  startedAt: string;
  completedAt: string | null;
  lastHeartbeat: string;
  updatedAt: string;
  verification: UpdateVerificationDetails | null;
  error: string | null;
  recoveryInstructions: string | null;
}

const PACKAGE_NAME = EXPECTED_PACKAGE_NAME;

export function getUpdateSettingsPath(customDataDir?: string): string {
  return path.join(getAppPaths(customDataDir).configDir, 'updates.json');
}

export function getUpdateStatePath(customDataDir?: string): string {
  return path.join(getAppPaths(customDataDir).updatesDir, 'state.json');
}

export function getUpdateHistoryPath(customDataDir?: string): string {
  return path.join(getAppPaths(customDataDir).updatesDir, 'history.json');
}

export function getUpdateLogPath(customDataDir?: string): string {
  return path.join(getAppPaths(customDataDir).updatesDir, 'updater.log');
}

export function getUpdateLockPath(customDataDir?: string): string {
  return path.join(getAppPaths(customDataDir).updatesDir, 'update.lock');
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, filePath);
}

export function loadUpdateSettings(customDataDir?: string): UpdateSettings {
  const filePath = getUpdateSettingsPath(customDataDir);
  const defaults: UpdateSettings = {
    policy: 'notify',
    channel: 'stable',
    lastCheckedAt: null,
    lastAvailableVersion: null,
    backupRetentionCount: 5,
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
      backupRetentionCount:
        typeof parsed.backupRetentionCount === 'number' && parsed.backupRetentionCount >= 1
          ? Math.floor(parsed.backupRetentionCount)
          : 5,
    };
  } catch {
    return defaults;
  }
}

export function saveUpdateSettings(settings: UpdateSettings, customDataDir?: string): void {
  const paths = ensureAppDirectories(customDataDir);
  writeJsonAtomic(path.join(paths.configDir, 'updates.json'), settings);
}

export function appendUpdateHistory(entry: UpdateState, customDataDir?: string): void {
  const paths = ensureAppDirectories(customDataDir);
  const filePath = path.join(paths.updatesDir, 'history.json');
  let history: UpdateState[] = [];
  if (fs.existsSync(filePath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (Array.isArray(parsed)) history = parsed as UpdateState[];
    } catch {
      history = [];
    }
  }
  history.unshift(entry);
  writeJsonAtomic(filePath, history.slice(0, 50));
}

export function readUpdateHistory(customDataDir?: string): UpdateState[] {
  const filePath = getUpdateHistoryPath(customDataDir);
  if (!fs.existsSync(filePath)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return Array.isArray(parsed) ? (parsed as UpdateState[]) : [];
  } catch {
    return [];
  }
}

export function readUpdateState(customDataDir?: string): UpdateState | null {
  const filePath = getUpdateStatePath(customDataDir);
  if (!fs.existsSync(filePath)) return null;
  try {
    const state = JSON.parse(fs.readFileSync(filePath, 'utf8')) as UpdateState;
    // Detect interrupted updater if process vanished while in active phase
    const activePhases: UpdatePhase[] = [
      'DOWNLOADING',
      'VALIDATING',
      'BACKING_UP',
      'STOPPING',
      'INSTALLING',
      'MIGRATING',
      'VERIFYING',
      'STARTING',
      'ROLLING_BACK',
    ];
    if (
      activePhases.includes(state.phase) &&
      state.updaterPid &&
      !isPidAlive(state.updaterPid)
    ) {
      return {
        ...state,
        phase: 'INTERRUPTED',
        error: `Updater process (PID ${state.updaterPid}) exited before completing phase "${state.phase}".`,
        recoveryInstructions: `Run \`connect update retry\` or \`npm install -g ${PACKAGE_NAME}@${state.targetVersion || 'latest'}\`.`,
      };
    }
    return state;
  } catch {
    return null;
  }
}

export function writeUpdateState(state: UpdateState, customDataDir?: string): void {
  const paths = ensureAppDirectories(customDataDir);
  writeJsonAtomic(path.join(paths.updatesDir, 'state.json'), state);
}

export function isUpdateLockStale(customDataDir?: string): { locked: boolean; stale: boolean; pid: number | null } {
  const lockPath = getUpdateLockPath(customDataDir);
  if (!fs.existsSync(lockPath)) return { locked: false, stale: false, pid: null };
  try {
    const raw = fs.readFileSync(lockPath, 'utf8').trim();
    const pid = Number(raw);
    if (!Number.isInteger(pid) || pid <= 0) {
      return { locked: true, stale: true, pid: null };
    }
    if (!isPidAlive(pid)) {
      return { locked: true, stale: true, pid };
    }
    return { locked: true, stale: false, pid };
  } catch {
    return { locked: true, stale: true, pid: null };
  }
}

export function clearStaleUpdateLock(customDataDir?: string): boolean {
  const status = isUpdateLockStale(customDataDir);
  if (status.locked && status.stale) {
    fs.rmSync(getUpdateLockPath(customDataDir), { force: true });
    return true;
  }
  return false;
}

export function detectInstallMethod(): 'global-npm' | 'source-checkout' | 'local-npm' | 'unknown' {
  const pkgRoot = getInstalledPackageRoot();
  if (fs.existsSync(path.join(pkgRoot, '.git')) && fs.existsSync(path.join(pkgRoot, 'src', 'cli', 'index.ts'))) {
    return 'source-checkout';
  }
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const npmRoot = spawnSync(npmCmd, ['root', '-g'], { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] });
  if (npmRoot.status === 0 && npmRoot.stdout?.trim()) {
    const globalPkgDir = path.join(npmRoot.stdout.trim(), '@hostqubix', 'connect');
    try {
      if (fs.existsSync(globalPkgDir) && fs.realpathSync(globalPkgDir) === fs.realpathSync(pkgRoot)) {
        return 'global-npm';
      }
    } catch {
      if (path.resolve(globalPkgDir) === path.resolve(pkgRoot)) return 'global-npm';
    }
  }
  if (pkgRoot.includes(`${path.sep}node_modules${path.sep}`)) {
    return 'local-npm';
  }
  return 'unknown';
}

export async function checkForUpdates(options: {
  channel?: UpdateChannel;
  registryUrl?: string;
  customDataDir?: string;
  timeoutMs?: number;
} = {}): Promise<{
  currentVersion: string;
  channel: UpdateChannel;
  distTag: string;
  latestVersion: string | null;
  updateAvailable: boolean;
  installMethod: string;
  published: boolean;
  checkedLive: boolean;
  message: string;
}> {
  const currentVersion = getInstalledVersion();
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
      headers: { Accept: 'application/json', 'Cache-Control': 'no-cache' },
      signal: AbortSignal.timeout(options.timeoutMs ?? 8000),
    });

    if (res.status === 404) {
      return {
        currentVersion,
        channel,
        distTag,
        latestVersion: null,
        updateAvailable: false,
        installMethod,
        published: false,
        checkedLive: true,
        message: `Package ${PACKAGE_NAME} was not found on ${registry}.`,
      };
    }

    if (!res.ok) {
      return {
        currentVersion,
        channel,
        distTag,
        latestVersion: null,
        updateAvailable: false,
        installMethod,
        published: false,
        checkedLive: false,
        message: `Unable to verify updates: registry responded with HTTP ${res.status}.`,
      };
    }

    const data = (await res.json()) as { 'dist-tags'?: Record<string, string> };
    const latestVersion = data['dist-tags']?.[distTag] ?? null;
    if (!latestVersion) {
      return {
        currentVersion,
        channel,
        distTag,
        latestVersion: null,
        updateAvailable: false,
        installMethod,
        published: true,
        checkedLive: true,
        message: `No version found for dist-tag "${distTag}".`,
      };
    }

    const cmp = compareVersions(currentVersion, latestVersion);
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
      currentVersion,
      channel,
      distTag,
      latestVersion,
      updateAvailable,
      installMethod,
      published: true,
      checkedLive: true,
      message: updateAvailable
        ? `Update available: ${currentVersion} -> ${latestVersion} (${channel})`
        : [
            'HostQubix Connect is up to date.',
            '',
            `Installed version: ${currentVersion}`,
            `Latest version:    ${latestVersion}`,
            `Channel:           ${channel}`,
          ].join('\n'),
    };
  } catch (err) {
    return {
      currentVersion,
      channel,
      distTag,
      latestVersion: null,
      updateAvailable: false,
      installMethod,
      published: false,
      checkedLive: false,
      message: `Unable to reach npm registry (${registry}): ${(err as Error).message}`,
    };
  }
}

export function buildDetachedUpdaterScript(params: {
  updateId?: string;
  fromVersion?: string;
  targetVersion: string;
  dataDir: string;
  restartAfter: boolean;
  cliEntrypoint: string;
  nodeExecutable?: string;
  registryUrl?: string;
  installPrefix?: string;
}): string {
  const statePath = path.join(params.dataDir, 'updates', 'state.json');
  const historyPath = path.join(params.dataDir, 'updates', 'history.json');
  const logPath = path.join(params.dataDir, 'updates', 'updater.log');
  const lockPath = path.join(params.dataDir, 'updates', 'update.lock');
  const nodeBin = params.nodeExecutable || process.execPath;
  const target = `${PACKAGE_NAME}@${params.targetVersion}`;

  return `
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const statePath = ${JSON.stringify(statePath)};
const historyPath = ${JSON.stringify(historyPath)};
const logPath = ${JSON.stringify(logPath)};
const lockPath = ${JSON.stringify(lockPath)};
const expectedPackage = ${JSON.stringify(PACKAGE_NAME)};
const expectedVersion = ${JSON.stringify(params.targetVersion)};
const target = ${JSON.stringify(target)};
const nodeBin = ${JSON.stringify(nodeBin)};
const registryUrl = ${JSON.stringify(params.registryUrl || '')};
const installPrefix = ${JSON.stringify(params.installPrefix || '')};

function log(msg) {
  try {
    fs.mkdirSync(path.dirname(logPath), { recursive: true });
    fs.appendFileSync(logPath, '[' + new Date().toISOString() + '] ' + msg + '\\n');
  } catch {}
}

function writeAtomic(filePath, obj) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = filePath + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2));
  fs.renameSync(tmp, filePath);
}

function updateState(patch) {
  let cur = {};
  try { cur = JSON.parse(fs.readFileSync(statePath, 'utf8')); } catch {}
  const now = new Date().toISOString();
  const next = {
    ...cur,
    ...patch,
    updaterPid: process.pid,
    lastHeartbeat: now,
    updatedAt: now,
  };
  writeAtomic(statePath, next);
  return next;
}

function recordHistory(finalState) {
  let hist = [];
  try {
    const raw = JSON.parse(fs.readFileSync(historyPath, 'utf8'));
    if (Array.isArray(raw)) hist = raw;
  } catch {}
  hist.unshift(finalState);
  writeAtomic(historyPath, hist.slice(0, 50));
}

function fail(errorMessage, recoveryInstructions, verification) {
  log('FAILED: ' + errorMessage);
  const st = updateState({
    phase: 'FAILED',
    error: errorMessage,
    recoveryInstructions: recoveryInstructions || ('Run: npm install -g ' + target),
    completedAt: new Date().toISOString(),
    ...(verification ? { verification } : {}),
  });
  recordHistory(st);
  process.exit(1);
}

try {
  fs.writeFileSync(lockPath, String(process.pid) + '\\n');
  log('Starting update to ' + target);
  updateState({ phase: 'INSTALLING', progressPercent: 35, error: null });

  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const installArgs = ['install', '-g', target];
  if (registryUrl) installArgs.push('--registry', registryUrl);
  if (installPrefix) installArgs.push('--prefix', installPrefix);

  const res = spawnSync(npmCmd, installArgs, { encoding: 'utf8', timeout: 240000 });
  if (res.error || res.status !== 0) {
    const detail = (res.error && res.error.message) || (res.stderr || res.stdout || 'npm install failed').trim();
    fail('npm install failed: ' + detail);
  }

  log('Package install finished; beginning strict verification.');
  updateState({ phase: 'VERIFYING', progressPercent: 75 });

  // 1. Locate exact installed package root
  const rootArgs = ['root', '-g'];
  if (installPrefix) rootArgs.push('--prefix', installPrefix);
  const rootRes = spawnSync(npmCmd, rootArgs, { encoding: 'utf8', timeout: 15000 });
  if (rootRes.error || rootRes.status !== 0 || !rootRes.stdout.trim()) {
    fail('Unable to resolve installed npm global root directory.');
  }
  const installPath = path.join(rootRes.stdout.trim(), '@hostqubix', 'connect');
  const pkgJsonPath = path.join(installPath, 'package.json');
  if (!fs.existsSync(pkgJsonPath)) {
    fail('Installed package.json not found at ' + pkgJsonPath);
  }

  // 2. Verify installed package identity and package.json version
  const pkg = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8'));
  const packageIdentityOk = pkg.name === expectedPackage;
  const packageJsonVersion = typeof pkg.version === 'string' ? pkg.version.trim() : null;
  if (!packageIdentityOk) {
    fail('Package identity mismatch: expected ' + expectedPackage + ', found ' + pkg.name);
  }
  if (packageJsonVersion !== expectedVersion) {
    fail('Installed package.json version mismatch: expected ' + expectedVersion + ', received ' + packageJsonVersion);
  }

  // 3. Execute exact installed CLI entrypoint using Node.js directly (not PATH alone)
  const cliEntrypoint = path.join(installPath, 'dist', 'cli', 'index.js');
  if (!fs.existsSync(cliEntrypoint)) {
    fail('Installed CLI entrypoint not found at ' + cliEntrypoint);
  }
  const ver = spawnSync(nodeBin, [cliEntrypoint, '--version'], {
    cwd: installPath,
    encoding: 'utf8',
    timeout: 15000,
  });
  const actualCliVersion = (ver.stdout || '').trim();
  if (ver.error || ver.status !== 0 || actualCliVersion !== expectedVersion) {
    fail(
      'Version verification failed: expected ' + expectedVersion + ', received ' + (actualCliVersion || 'empty') + (ver.stderr ? ' (' + ver.stderr.trim() + ')' : ''),
      'Run: npm install -g ' + target + ' && connect --version',
      {
        packageIdentityOk,
        packageJsonVersion,
        cliVersion: actualCliVersion || null,
        cliEntrypoint,
        installPath,
        runtimeRestarted: false,
        shadowedWarning: null,
      },
    );
  }

  // 4. Check for shadowed global connect executable on PATH
  let shadowedWarning = null;
  const pathCheck = spawnSync('connect', ['--version'], { encoding: 'utf8', timeout: 10000 });
  if (!pathCheck.error && pathCheck.status === 0) {
    const pathVer = (pathCheck.stdout || '').trim();
    if (pathVer && pathVer !== expectedVersion) {
      shadowedWarning = 'PATH connect reports ' + pathVer + ' instead of ' + expectedVersion + ' (multiple global installations detected).';
      log('WARNING: ' + shadowedWarning);
    }
  }

  // 5. Restart runtime if previously running
  let runtimeRestarted = false;
  if (${JSON.stringify(params.restartAfter)}) {
    updateState({ phase: 'STARTING', progressPercent: 90 });
    const startRes = spawnSync(nodeBin, [cliEntrypoint, 'start', '--background', '--no-browser'], {
      stdio: 'ignore',
      timeout: 30000,
    });
    runtimeRestarted = startRes.status === 0;
  }

  log('Update verified successfully: ' + expectedVersion);
  const completed = updateState({
    phase: 'COMPLETED',
    progressPercent: 100,
    installedVersion: actualCliVersion,
    installPath,
    completedAt: new Date().toISOString(),
    verification: {
      packageIdentityOk,
      packageJsonVersion,
      cliVersion: actualCliVersion,
      cliEntrypoint,
      installPath,
      runtimeRestarted,
      shadowedWarning,
    },
    error: null,
    recoveryInstructions: null,
  });
  recordHistory(completed);
} catch (err) {
  fail(err && err.message ? err.message : String(err));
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
  registryUrl?: string;
} = {}): Promise<{ ok: boolean; upToDate?: boolean; message: string; state?: UpdateState }> {
  const paths = ensureAppDirectories(options.customDataDir);
  const installedVersion = getInstalledVersion();
  const channel = options.channel ?? loadUpdateSettings(paths.root).channel;
  const check = await checkForUpdates({
    channel,
    registryUrl: options.registryUrl,
    customDataDir: paths.root,
  });

  if (!options.targetVersion && !check.checkedLive) {
    return {
      ok: false,
      message: `${check.message}\nRefusing to report up to date because the npm registry could not be verified.`,
    };
  }

  const targetVersion = options.targetVersion || check.latestVersion;
  if (!targetVersion) {
    return { ok: false, message: check.message };
  }

  const cmp = compareVersions(targetVersion, installedVersion);
  if (cmp < 0) {
    return {
      ok: false,
      message: `Refusing blind downgrade from ${installedVersion} to ${targetVersion}.`,
    };
  }

  if (cmp === 0) {
    return {
      ok: true,
      upToDate: true,
      message: [
        'HostQubix Connect is up to date.',
        '',
        `Installed version: ${installedVersion}`,
        `Latest version:    ${targetVersion}`,
        `Channel:           ${channel}`,
      ].join('\n'),
    };
  }

  if (options.dryRun) {
    return {
      ok: true,
      message: `[Dry run] Would update ${PACKAGE_NAME} from ${installedVersion} to ${targetVersion} (channel: ${channel}, method: ${check.installMethod}).`,
    };
  }

  // Auto-recover stale lock from crashed updater
  clearStaleUpdateLock(paths.root);
  const lockStatus = isUpdateLockStale(paths.root);
  if (lockStatus.locked && !lockStatus.stale) {
    return {
      ok: false,
      message: `Another update is currently in progress (PID ${lockStatus.pid}). Check \`connect update status\`.`,
    };
  }

  fs.writeFileSync(getUpdateLockPath(paths.root), `${process.pid}\n`, { mode: 0o600 });

  const updateId = crypto.randomUUID();
  const now = new Date().toISOString();
  const state: UpdateState = {
    updateId,
    phase: 'BACKING_UP',
    progressPercent: 15,
    fromVersion: installedVersion,
    targetVersion,
    installedVersion,
    channel,
    backupPath: null,
    updaterPid: process.pid,
    installPath: getInstalledPackageRoot(),
    wasRunning: false,
    startedAt: now,
    completedAt: null,
    lastHeartbeat: now,
    updatedAt: now,
    verification: null,
    error: null,
    recoveryInstructions: null,
  };
  writeUpdateState(state, paths.root);

  try {
    const backup = await createConsistentBackup({
      name: `pre-update-${installedVersion}-to-${targetVersion}`,
    });
    state.backupPath = backup.filePath;
    state.progressPercent = 25;

    const runtime = isRuntimeRunning(paths.root);
    state.wasRunning = runtime.running;
    if (runtime.running) {
      state.phase = 'STOPPING';
      writeUpdateState(state, paths.root);
      await stopRunningSupervisor({ dataDir: paths.root, timeoutMs: 15_000 });
    }

    const updaterScriptPath = path.join(paths.updatesDir, 'updater.cjs');
    const script = buildDetachedUpdaterScript({
      updateId,
      fromVersion: installedVersion,
      targetVersion,
      dataDir: paths.root,
      restartAfter: runtime.running,
      cliEntrypoint: path.join(getInstalledPackageRoot(), 'dist', 'cli', 'index.js'),
      nodeExecutable: process.execPath,
      registryUrl: options.registryUrl,
    });
    fs.writeFileSync(updaterScriptPath, script, { mode: 0o600 });

    const child = spawn(process.execPath, [updaterScriptPath], {
      detached: true,
      stdio: 'ignore',
      shell: false,
    });
    child.unref();

    state.phase = 'DOWNLOADING';
    state.updaterPid = child.pid ?? null;
    state.lastHeartbeat = new Date().toISOString();
    state.updatedAt = state.lastHeartbeat;
    writeUpdateState(state, paths.root);

    return {
      ok: true,
      state,
      message: [
        `Update started: ${installedVersion} -> ${targetVersion} (${channel})`,
        `  Backup:    ${backup.filePath}`,
        `  Update ID: ${updateId}`,
        `  Track:     connect update status`,
      ].join('\n'),
    };
  } catch (err) {
    fs.rmSync(getUpdateLockPath(paths.root), { force: true });
    state.phase = 'FAILED';
    state.error = (err as Error).message;
    state.completedAt = new Date().toISOString();
    state.recoveryInstructions = `Run \`connect update retry\` or \`npm install -g ${PACKAGE_NAME}@${targetVersion}\`.`;
    writeUpdateState(state, paths.root);
    appendUpdateHistory(state, paths.root);
    return { ok: false, state, message: `Update failed before launch: ${(err as Error).message}` };
  }
}

export function cancelActiveUpdate(customDataDir?: string): { ok: boolean; message: string } {
  const lockStatus = isUpdateLockStale(customDataDir);
  if (!lockStatus.locked) {
    return { ok: true, message: 'No active update to cancel.' };
  }
  if (lockStatus.stale) {
    clearStaleUpdateLock(customDataDir);
  }
  const state = readUpdateState(customDataDir);
  if (state) {
    const next: UpdateState = {
      ...state,
      phase: 'CANCELLED',
      completedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      error: 'Cancelled by user.',
    };
    writeUpdateState(next, customDataDir);
    appendUpdateHistory(next, customDataDir);
  }
  fs.rmSync(getUpdateLockPath(customDataDir), { force: true });
  return { ok: true, message: 'Cleared update lock and marked state as CANCELLED.' };
}

export function runUpdateDoctor(customDataDir?: string): Array<{
  check: string;
  status: 'PASS' | 'WARNING' | 'ERROR' | 'SKIPPED';
  message: string;
}> {
  const paths = getAppPaths(customDataDir);
  const lockStatus = isUpdateLockStale(paths.root);
  const state = readUpdateState(paths.root);
  const settings = loadUpdateSettings(paths.root);
  const installedVersion = getInstalledVersion();
  const method = detectInstallMethod();

  return [
    {
      check: 'installed-version',
      status: 'PASS',
      message: `${PACKAGE_NAME}@${installedVersion} (${method}) at ${getInstalledPackageRoot()}`,
    },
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
      status: lockStatus.locked ? (lockStatus.stale ? 'WARNING' : 'WARNING') : 'PASS',
      message: lockStatus.locked
        ? lockStatus.stale
          ? `Stale update lock detected (PID ${lockStatus.pid ?? 'unknown'} not running). Run \`connect update cancel\`.`
          : `Active update lock held by PID ${lockStatus.pid}.`
        : 'No active update lock.',
    },
    {
      check: 'last-update-state',
      status: state?.phase === 'FAILED' || state?.phase === 'INTERRUPTED' ? 'ERROR' : 'PASS',
      message: state
        ? `Last state: ${state.phase} (${state.fromVersion} -> ${state.targetVersion ?? 'n/a'}, installed=${state.installedVersion ?? installedVersion})`
        : 'No previous update recorded.',
    },
  ];
}
