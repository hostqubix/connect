import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getInstalledPackageRoot, getInstalledVersion, EXPECTED_PACKAGE_NAME } from '@/config/version';
import { isRuntimeRunning, stopRunningSupervisor } from '@/server/runtime/supervisor';
import { getServiceStatus, uninstallService, type ServiceScope } from '@/server/services';
import { getAppPaths } from '@/server/storage/paths';

export interface UninstallPlan {
  packageName: string;
  installedVersion: string;
  installPath: string;
  isGlobalNpmInstall: boolean;
  npmGlobalRoot: string | null;
  dataDir: string;
  purgeData: boolean;
  runtimeRunning: boolean;
  servicesInstalled: Array<{ scope: ServiceScope; unitPath: string | null }>;
  willRemove: string[];
  willPreserve: string[];
}

/**
 * Validates that a directory is safe to recursively delete (never root,
 * home directory, npm global root, or outside Connect-owned paths).
 */
export function assertSafePurgeTarget(targetDir: string, npmGlobalRoot?: string | null): void {
  const resolved = path.resolve(targetDir);
  const parsed = path.parse(resolved);
  if (resolved === parsed.root) {
    throw new Error(`Refusing to delete filesystem root: ${resolved}`);
  }
  const home = path.resolve(os.homedir());
  if (resolved === home) {
    throw new Error(`Refusing to delete user home directory: ${resolved}`);
  }
  if (npmGlobalRoot && resolved === path.resolve(npmGlobalRoot)) {
    throw new Error(`Refusing to delete npm global root directory: ${resolved}`);
  }
  const baseName = path.basename(resolved).toLowerCase();
  if (!baseName.includes('connect') && !baseName.includes('hostqubix')) {
    throw new Error(
      `Refusing to purge directory that does not appear Connect-owned: ${resolved}`,
    );
  }
}

export function detectNpmGlobalRoot(): string | null {
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const res = spawnSync(npmCmd, ['root', '-g'], {
    encoding: 'utf8',
    timeout: 8000,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  if (res.status === 0 && res.stdout?.trim()) {
    return res.stdout.trim();
  }
  return null;
}

export function buildUninstallPlan(options: { purgeData?: boolean; customDataDir?: string } = {}): UninstallPlan {
  const purgeData = Boolean(options.purgeData);
  const installPath = getInstalledPackageRoot();
  const installedVersion = getInstalledVersion();
  const npmGlobalRoot = detectNpmGlobalRoot();
  const paths = getAppPaths(options.customDataDir);
  const runtime = isRuntimeRunning(paths.root);

  let isGlobalNpmInstall = false;
  if (npmGlobalRoot) {
    const candidate = path.join(npmGlobalRoot, '@hostqubix', 'connect');
    try {
      isGlobalNpmInstall =
        fs.existsSync(candidate) && fs.realpathSync(candidate) === fs.realpathSync(installPath);
    } catch {
      isGlobalNpmInstall = path.resolve(candidate) === path.resolve(installPath);
    }
  }

  const servicesInstalled: UninstallPlan['servicesInstalled'] = [];
  for (const scope of ['user', 'system'] as ServiceScope[]) {
    const s = getServiceStatus(scope);
    if (s.installed) {
      servicesInstalled.push({ scope, unitPath: s.unitPath });
    }
  }

  const willRemove: string[] = [
    'Connect runtime supervisor & managed background processes',
    ...servicesInstalled.map((s) => `Native ${s.scope} service (${s.unitPath ?? s.scope})`),
  ];
  if (isGlobalNpmInstall) {
    willRemove.push(`Global npm package ${EXPECTED_PACKAGE_NAME} (${installPath})`);
  }

  const willPreserve: string[] = [
    'Your actual development project source directories',
    'Remote Cloudflare tunnels, DNS records, and zones',
    'Node.js, npm, and unrelated global packages',
  ];

  if (purgeData) {
    willRemove.push(`Local Connect data directory (${paths.root})`);
  } else {
    willPreserve.unshift(`Local Connect data directory (${paths.root}) — DB, keys, credentials, backups, config`);
  }

  return {
    packageName: EXPECTED_PACKAGE_NAME,
    installedVersion,
    installPath,
    isGlobalNpmInstall,
    npmGlobalRoot,
    dataDir: paths.root,
    purgeData,
    runtimeRunning: runtime.running,
    servicesInstalled,
    willRemove,
    willPreserve,
  };
}

export function buildDetachedUninstallerScript(params: {
  packageName: string;
  installPrefix?: string | null;
  dataDirToPurge?: string | null;
  logPath: string;
}): string {
  return `
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const pkgName = ${JSON.stringify(params.packageName)};
const dataDir = ${JSON.stringify(params.dataDirToPurge || '')};
const logPath = ${JSON.stringify(params.logPath)};

function log(msg) {
  try {
    fs.appendFileSync(logPath, '[' + new Date().toISOString() + '] ' + msg + '\\n');
  } catch {}
}

setTimeout(() => {
  try {
    const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    log('Running npm uninstall -g ' + pkgName);
    const res = spawnSync(npmCmd, ['uninstall', '-g', pkgName], { encoding: 'utf8', timeout: 120000 });
    if (res.status !== 0) {
      log('npm uninstall failed: ' + (res.stderr || res.stdout || '').trim());
    } else {
      log('Global npm package removed.');
    }
    if (dataDir && fs.existsSync(dataDir)) {
      fs.rmSync(dataDir, { recursive: true, force: true });
      log('Purged data directory: ' + dataDir);
    }
    log('Uninstall complete.');
  } catch (err) {
    log('Uninstall error: ' + err.message);
  }
}, 400);
`;
}

export async function executeUninstall(options: {
  purgeData?: boolean;
  dryRun?: boolean;
  uninstallPackage?: boolean;
  customDataDir?: string;
} = {}): Promise<{
  ok: boolean;
  plan: UninstallPlan;
  removedServices: string[];
  blockedServices: string[];
  dataPurged: boolean;
  detachedUninstallerScheduled: boolean;
  message: string;
}> {
  const plan = buildUninstallPlan(options);

  if (options.dryRun) {
    return {
      ok: true,
      plan,
      removedServices: [],
      blockedServices: [],
      dataPurged: false,
      detachedUninstallerScheduled: false,
      message: 'Dry run complete. Nothing was removed.',
    };
  }

  // 1. Stop runtime supervisor gracefully
  await stopRunningSupervisor({ dataDir: plan.dataDir, timeoutMs: 15_000 });

  // 2. Remove installed native services
  const removedServices: string[] = [];
  const blockedServices: string[] = [];
  for (const svc of plan.servicesInstalled) {
    const res = uninstallService(svc.scope);
    if (res.ok) removedServices.push(svc.scope);
    else blockedServices.push(`${svc.scope}: ${res.message}`);
  }

  // 3. Optionally purge Connect-owned data directory (with strict safety validation)
  let dataPurged = false;
  if (plan.purgeData) {
    assertSafePurgeTarget(plan.dataDir, plan.npmGlobalRoot);
  }

  const shouldDetachNpmUninstall =
    options.uninstallPackage !== false && plan.isGlobalNpmInstall;

  if (shouldDetachNpmUninstall) {
    const logPath = path.join(os.tmpdir(), `connect-uninstall-${Date.now()}.log`);
    const scriptPath = path.join(os.tmpdir(), `connect-uninstaller-${Date.now()}.cjs`);
    const script = buildDetachedUninstallerScript({
      packageName: plan.packageName,
      dataDirToPurge: plan.purgeData ? plan.dataDir : null,
      logPath,
    });
    fs.writeFileSync(scriptPath, script, { mode: 0o600 });
    const child = spawn(process.execPath, [scriptPath], {
      detached: true,
      stdio: 'ignore',
      shell: false,
    });
    child.unref();

    return {
      ok: blockedServices.length === 0,
      plan,
      removedServices,
      blockedServices,
      dataPurged: plan.purgeData,
      detachedUninstallerScheduled: true,
      message: [
        'Stopped Connect runtime and removed accessible services.',
        `Detached uninstaller scheduled to remove ${plan.packageName}${plan.purgeData ? ` and purge ${plan.dataDir}` : ' (user data preserved)'}.`,
        `Log: ${logPath}`,
      ].join('\n'),
    };
  }

  // Non-global / source checkout: purge synchronously only when explicitly requested
  if (plan.purgeData && fs.existsSync(plan.dataDir)) {
    fs.rmSync(plan.dataDir, { recursive: true, force: true });
    dataPurged = true;
  }

  return {
    ok: blockedServices.length === 0,
    plan,
    removedServices,
    blockedServices,
    dataPurged,
    detachedUninstallerScheduled: false,
    message: [
      `Stopped Connect runtime and removed ${removedServices.length} service(s).`,
      blockedServices.length > 0 ? `Blocked services: ${blockedServices.join('; ')}` : '',
      plan.purgeData
        ? `Purged local data directory: ${plan.dataDir}`
        : `Preserved local data directory: ${plan.dataDir}`,
      plan.isGlobalNpmInstall
        ? ''
        : `To remove a global npm installation manually: npm uninstall -g ${plan.packageName}`,
    ]
      .filter(Boolean)
      .join('\n'),
  };
}
