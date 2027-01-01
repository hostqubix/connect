import fs from 'node:fs';
import os from 'node:os';
import { spawnSync } from 'node:child_process';

export type SupportedPlatform = 'darwin' | 'linux' | 'win32' | 'other';
export type ServiceManagerType = 'launchd' | 'systemd' | 'windows_service' | 'none';

export interface PlatformCapabilities {
  platform: SupportedPlatform;
  osName: string;
  osRelease: string;
  arch: string;
  nodeVersion: string;
  totalMemoryBytes: number;
  freeMemoryBytes: number;
  diskFreeBytes: number | null;
  hasHomebrew: boolean;
  hasWinget: boolean;
  hasDocker: boolean;
  hasPm2Binary: boolean;
  hasSecretTool: boolean;
  hasSystemctl: boolean;
  serviceManager: ServiceManagerType;
  isElevated: boolean;
  supportsIcmpPing: boolean;
  supportsNativeStartup: boolean;
  installMethods: string[];
  limitations: string[];
}

export function commandExists(bin: string): boolean {
  const checker = process.platform === 'win32' ? 'where' : 'which';
  try {
    const res = spawnSync(checker, [bin], {
      encoding: 'utf8',
      timeout: 3000,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return res.status === 0 && Boolean(res.stdout?.trim());
  } catch {
    return false;
  }
}

export function resolveExecutablePath(bin: string): string | null {
  const checker = process.platform === 'win32' ? 'where' : 'which';
  try {
    const res = spawnSync(checker, [bin], {
      encoding: 'utf8',
      timeout: 3000,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    if (res.status === 0 && res.stdout) {
      const firstLine = res.stdout.trim().split(/\r?\n/)[0]?.trim();
      return firstLine || null;
    }
  } catch {
    // ignore
  }
  return null;
}

export function isProcessElevated(): boolean {
  if (process.platform === 'win32') {
    try {
      const res = spawnSync('net', ['session'], { stdio: 'ignore', timeout: 2000 });
      return res.status === 0;
    } catch {
      return false;
    }
  }
  return typeof process.getuid === 'function' ? process.getuid() === 0 : false;
}

export function getFreeDiskBytes(targetPath: string): number | null {
  try {
    const stat = fs.statfsSync(targetPath);
    return stat.bavail * stat.bsize;
  } catch {
    return null;
  }
}

export function detectPlatformCapabilities(dataDirPath: string): PlatformCapabilities {
  const rawPlatform = process.platform;
  const platform: SupportedPlatform =
    rawPlatform === 'darwin' || rawPlatform === 'linux' || rawPlatform === 'win32'
      ? rawPlatform
      : 'other';

  const hasHomebrew = platform === 'darwin' && commandExists('brew');
  const hasWinget = platform === 'win32' && commandExists('winget');
  const hasDocker = commandExists('docker');
  const hasSystemctl = platform === 'linux' && commandExists('systemctl');
  const hasSecretTool = platform === 'linux' && commandExists('secret-tool');
  const hasPm2Binary = commandExists('pm2') || fs.existsSync('node_modules/.bin/pm2');

  let serviceManager: ServiceManagerType = 'none';
  if (platform === 'darwin') serviceManager = 'launchd';
  else if (platform === 'linux' && hasSystemctl) serviceManager = 'systemd';
  else if (platform === 'win32') serviceManager = 'windows_service';

  const installMethods: string[] = ['binary'];
  if (hasHomebrew) installMethods.unshift('homebrew');
  if (hasWinget) installMethods.unshift('winget');
  if (platform === 'linux') {
    if (commandExists('dpkg')) installMethods.push('deb');
    if (commandExists('rpm')) installMethods.push('rpm');
  }

  const limitations: string[] = [];
  if (platform === 'linux' && !hasSystemctl) {
    limitations.push('systemd not detected; automatic startup uses manual or background supervisor mode.');
  }
  if (platform === 'win32') {
    limitations.push('pm2 startup is not natively supported on Windows; use Task Scheduler or Windows Service integration.');
  }
  if (platform === 'linux' && !hasSecretTool) {
    limitations.push('libsecret/secret-tool not detected; encryption key uses restrictive 0600 file fallback.');
  }
  if (isProcessElevated()) {
    limitations.push('Process is running with elevated privileges; standard non-root user execution is recommended.');
  }

  const osName =
    platform === 'darwin'
      ? 'macOS'
      : platform === 'win32'
        ? 'Windows'
        : platform === 'linux'
          ? 'Linux'
          : rawPlatform;

  return {
    platform,
    osName,
    osRelease: os.release(),
    arch: process.arch,
    nodeVersion: process.version,
    totalMemoryBytes: os.totalmem(),
    freeMemoryBytes: os.freemem(),
    diskFreeBytes: getFreeDiskBytes(dataDirPath),
    hasHomebrew,
    hasWinget,
    hasDocker,
    hasPm2Binary,
    hasSecretTool,
    hasSystemctl,
    serviceManager,
    isElevated: isProcessElevated(),
    supportsIcmpPing: commandExists('ping'),
    supportsNativeStartup: serviceManager !== 'none',
    installMethods,
    limitations,
  };
}

export function isPidAlive(pid: number | null | undefined): boolean {
  if (!pid || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    return code === 'EPERM';
  }
}

export function terminatePidGracefully(pid: number, force = false): boolean {
  if (!pid || pid <= 0) return false;
  try {
    if (process.platform === 'win32') {
      const args = ['/PID', String(pid), '/T'];
      if (force) args.push('/F');
      const res = spawnSync('taskkill', args, { stdio: 'ignore', timeout: 5000 });
      return res.status === 0;
    }
    process.kill(pid, force ? 'SIGKILL' : 'SIGTERM');
    return true;
  } catch {
    return false;
  }
}
