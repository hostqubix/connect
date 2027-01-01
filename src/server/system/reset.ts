import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { closeDatabase } from '@/server/database/client';
import { resetMigrationCache, runMigrations } from '@/server/database/migrate';
import { clearKeyCache } from '@/server/encryption/key-store';
import { isRuntimeRunning } from '@/server/runtime/supervisor';
import { terminatePidGracefully } from '@/server/platforms';
import { ensureAppDirectories, getAppPaths } from '@/server/storage/paths';

const KEYCHAIN_SERVICE = 'HostQubix Connect Master Key';
const KEYCHAIN_ACCOUNT = 'hostqubix-connect';

export interface ResetOptions {
  customDataDir?: string;
  includeBinaries?: boolean;
  includeBackups?: boolean;
  stopProcesses?: boolean;
  reinitialize?: boolean;
}

export interface ResetReport {
  dataDir: string;
  removedEntries: string[];
  preservedEntries: string[];
  keychainCleared: boolean;
  reinitialized: boolean;
}

function safeRemovePath(target: string, allowedRoot: string): boolean {
  const resolvedRoot = path.resolve(allowedRoot);
  const resolvedTarget = path.resolve(target);
  const rel = path.relative(resolvedRoot, resolvedTarget);
  if (rel.startsWith('..') || path.isAbsolute(rel) || rel === '') {
    throw new Error(`Refusing to delete path outside application data directory: ${resolvedTarget}`);
  }
  if (!fs.existsSync(resolvedTarget)) return false;

  // Retry briefly on Windows file-locking errors
  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      fs.rmSync(resolvedTarget, { recursive: true, force: true });
      return true;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr;
}

function stopApplicationSupervisor(customDataDir?: string): void {
  const { running, meta } = isRuntimeRunning(customDataDir);
  if (running && meta?.supervisorPid) {
    terminatePidGracefully(meta.supervisorPid, false);
  }
}

function tryClearMacKeychain(): boolean {
  if (process.platform !== 'darwin') return false;
  if (process.env.HOSTQUBIX_DISABLE_KEYCHAIN === 'true') return false;
  try {
    const res = spawnSync(
      'security',
      ['delete-generic-password', '-s', KEYCHAIN_SERVICE, '-a', KEYCHAIN_ACCOUNT],
      { stdio: 'ignore', timeout: 3000 },
    );
    return res.status === 0;
  } catch {
    return false;
  }
}

/**
 * Centralized factory reset implementation used by both CLI (`npm run reset`)
 * and GUI (`Settings → System → Reset Application`).
 *
 * NEVER deletes:
 * - User project source directories
 * - Application source code or node_modules
 * - Unrelated PM2 processes
 * - Independently installed system binaries (e.g. Homebrew cloudflared)
 * - Remote Cloudflare tunnels, DNS records, zones, or accounts
 */
export function performFactoryReset(options: ResetOptions = {}): ResetReport {
  const paths = getAppPaths(options.customDataDir);
  const root = paths.root;

  if (options.stopProcesses !== false) {
    stopApplicationSupervisor(options.customDataDir);
  }

  closeDatabase();
  clearKeyCache();
  resetMigrationCache();

  const removedEntries: string[] = [];
  const preservedEntries: string[] = [];

  const alwaysRemove = [
    'database',
    'credentials',
    'connectors',
    'configurations',
    'projects',
    'logs',
    'payloads',
    'downloads',
    'updates',
    'spool',
    'runtime',
  ];

  for (const name of alwaysRemove) {
    const target = path.join(root, name);
    if (safeRemovePath(target, root)) {
      removedEntries.push(name);
    }
  }

  if (options.includeBinaries) {
    if (safeRemovePath(path.join(root, 'bin'), root)) {
      removedEntries.push('bin');
    }
  } else if (fs.existsSync(path.join(root, 'bin'))) {
    preservedEntries.push('bin');
  }

  if (options.includeBackups) {
    if (safeRemovePath(path.join(root, 'backups'), root)) {
      removedEntries.push('backups');
    }
  } else if (fs.existsSync(path.join(root, 'backups'))) {
    preservedEntries.push('backups');
  }

  const keychainCleared = options.customDataDir ? false : tryClearMacKeychain();

  let reinitialized = false;
  if (options.reinitialize !== false) {
    ensureAppDirectories(options.customDataDir);
    if (!options.customDataDir) {
      runMigrations();
    }
    reinitialized = true;
  }

  return {
    dataDir: root,
    removedEntries,
    preservedEntries,
    keychainCleared,
    reinitialized,
  };
}
