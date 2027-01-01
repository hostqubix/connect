import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { commandExists } from '@/server/platforms';
import { ensureAppDirectories, getAppPaths } from '@/server/storage/paths';

export type ServiceScope = 'user' | 'system';
export type NativeServiceKind = 'launchd' | 'systemd' | 'windows_task' | 'windows_service' | 'unsupported';

export interface ServiceInstallOptions {
  scope?: ServiceScope;
  enable?: boolean;
  start?: boolean;
  nodeExecutable?: string;
  cliEntrypoint?: string;
  dataDir?: string;
  workingDirectory?: string;
}

export interface ServiceStatusReport {
  platform: NodeJS.Platform;
  kind: NativeServiceKind;
  scope: ServiceScope;
  serviceName: string;
  unitPath: string | null;
  installed: boolean;
  enabled: boolean;
  running: boolean;
  autostartSupported: boolean;
  isWsl: boolean;
  lingeringEnabled: boolean | null;
  nodeExecutable: string;
  cliEntrypoint: string;
  notes: string[];
  definitionPreview?: string;
}

export interface ServiceActionResult {
  ok: boolean;
  action: string;
  scope: ServiceScope;
  kind: NativeServiceKind;
  unitPath: string | null;
  message: string;
  requiresElevation?: boolean;
  manualInstructions?: string[];
}

export const SERVICE_ID_MACOS = 'com.hostqubix.connect';
export const SERVICE_NAME_LINUX = 'hostqubix-connect.service';
export const SERVICE_NAME_WINDOWS = 'HostQubixConnect';

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function quoteSystemdArg(arg: string): string {
  if (/^[a-zA-Z0-9_./:=+-]+$/.test(arg)) return arg;
  return `"${arg.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

export function detectWsl(): boolean {
  if (process.platform !== 'linux') return false;
  if (process.env.WSL_DISTRO_NAME || process.env.WSL_INTEROP) return true;
  try {
    const version = fs.readFileSync('/proc/version', 'utf8').toLowerCase();
    return version.includes('microsoft') || version.includes('wsl');
  } catch {
    return false;
  }
}

export function detectSystemdLingering(username?: string): boolean | null {
  if (process.platform !== 'linux' || !commandExists('loginctl')) return null;
  const user = username || os.userInfo().username;
  const res = spawnSync('loginctl', ['show-user', user, '--property=Linger'], {
    encoding: 'utf8',
    timeout: 4000,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  if (res.status !== 0) return null;
  return res.stdout.trim().toLowerCase().includes('linger=yes');
}

export function resolveCliEntrypoint(): string {
  const candidates = [
    path.resolve(process.cwd(), 'dist', 'cli', 'index.js'),
    path.resolve(__dirname, '../../cli/index.js'),
    path.resolve(__dirname, '../../../dist/cli/index.js'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return candidates[0]!;
}

export function getServiceUnitPath(platform: NodeJS.Platform = process.platform, scope: ServiceScope = 'user'): string | null {
  if (platform === 'darwin') {
    return scope === 'system'
      ? `/Library/LaunchDaemons/${SERVICE_ID_MACOS}.plist`
      : path.join(os.homedir(), 'Library', 'LaunchAgents', `${SERVICE_ID_MACOS}.plist`);
  }
  if (platform === 'linux') {
    const xdgConfig = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
    return scope === 'system'
      ? `/etc/systemd/system/${SERVICE_NAME_LINUX}`
      : path.join(xdgConfig, 'systemd', 'user', SERVICE_NAME_LINUX);
  }
  if (platform === 'win32') {
    const paths = getAppPaths();
    return path.join(paths.configDir, `${SERVICE_NAME_WINDOWS}-${scope}.xml`);
  }
  return null;
}

export function generateMacOsLaunchdPlist(options: Required<Pick<ServiceInstallOptions, 'scope' | 'nodeExecutable' | 'cliEntrypoint' | 'dataDir' | 'workingDirectory'>> & { runAtLoad: boolean }): string {
  const logDir = path.join(options.dataDir, 'logs');
  const envEntries = [
    ['NODE_ENV', 'production'],
    ['CONNECT_HOME', options.dataDir],
    ['CONNECT_DATA_DIR', options.dataDir],
    ['PATH', `${path.dirname(options.nodeExecutable)}:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin`],
  ];

  const envXml = envEntries
    .map(([k, v]) => `    <key>${escapeXml(k!)}</key>\n    <string>${escapeXml(v!)}</string>`)
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${SERVICE_ID_MACOS}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${escapeXml(options.nodeExecutable)}</string>
    <string>${escapeXml(options.cliEntrypoint)}</string>
    <string>runtime</string>
    <string>run</string>
  </array>
  <key>WorkingDirectory</key>
  <string>${escapeXml(options.workingDirectory)}</string>
  <key>EnvironmentVariables</key>
  <dict>
${envXml}
  </dict>
  <key>RunAtLoad</key>
  <${options.runAtLoad ? 'true' : 'false'}/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>
  <key>ThrottleInterval</key>
  <integer>10</integer>
  <key>StandardOutPath</key>
  <string>${escapeXml(path.join(logDir, 'service-out.log'))}</string>
  <key>StandardErrorPath</key>
  <string>${escapeXml(path.join(logDir, 'service-err.log'))}</string>
</dict>
</plist>
`;
}

export function generateLinuxSystemdUnit(options: Required<Pick<ServiceInstallOptions, 'scope' | 'nodeExecutable' | 'cliEntrypoint' | 'dataDir' | 'workingDirectory'>>): string {
  const execStart = [
    quoteSystemdArg(options.nodeExecutable),
    quoteSystemdArg(options.cliEntrypoint),
    'runtime',
    'run',
  ].join(' ');
  const wantedBy = options.scope === 'system' ? 'multi-user.target' : 'default.target';

  return `[Unit]
Description=HostQubix Connect Runtime Supervisor
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=${quoteSystemdArg(options.workingDirectory)}
Environment="NODE_ENV=production"
Environment="CONNECT_HOME=${options.dataDir.replace(/"/g, '\\"')}"
Environment="CONNECT_DATA_DIR=${options.dataDir.replace(/"/g, '\\"')}"
ExecStart=${execStart}
Restart=on-failure
RestartSec=5
KillMode=control-group
TimeoutStopSec=20

[Install]
WantedBy=${wantedBy}
`;
}

export function generateWindowsTaskXml(options: Required<Pick<ServiceInstallOptions, 'nodeExecutable' | 'cliEntrypoint' | 'dataDir' | 'workingDirectory'>> & { enabled: boolean }): string {
  const args = `"${options.cliEntrypoint.replace(/"/g, '\\"')}" runtime run`;
  return `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.4" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Description>HostQubix Connect local development control center supervisor</Description>
  </RegistrationInfo>
  <Triggers>
    <LogonTrigger>
      <Enabled>${options.enabled ? 'true' : 'false'}</Enabled>
    </LogonTrigger>
  </Triggers>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>true</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <RestartOnFailure>
      <Interval>PT1M</Interval>
      <Count>5</Count>
    </RestartOnFailure>
    <Enabled>${options.enabled ? 'true' : 'false'}</Enabled>
    <Hidden>true</Hidden>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>${escapeXml(options.nodeExecutable)}</Command>
      <Arguments>${escapeXml(args)}</Arguments>
      <WorkingDirectory>${escapeXml(options.workingDirectory)}</WorkingDirectory>
    </Exec>
  </Actions>
</Task>
`;
}

export function generateWindowsServiceWinSwXml(options: Required<Pick<ServiceInstallOptions, 'nodeExecutable' | 'cliEntrypoint' | 'dataDir' | 'workingDirectory'>>): string {
  const logDir = path.join(options.dataDir, 'logs');
  return `<service>
  <id>${SERVICE_NAME_WINDOWS}</id>
  <name>HostQubix Connect</name>
  <description>HostQubix Connect local development control center runtime supervisor.</description>
  <executable>${escapeXml(options.nodeExecutable)}</executable>
  <arguments>"${escapeXml(options.cliEntrypoint)}" runtime run</arguments>
  <workingdirectory>${escapeXml(options.workingDirectory)}</workingdirectory>
  <env name="NODE_ENV" value="production" />
  <env name="CONNECT_HOME" value="${escapeXml(options.dataDir)}" />
  <env name="CONNECT_DATA_DIR" value="${escapeXml(options.dataDir)}" />
  <startmode>AutomaticDelayedStart</startmode>
  <onfailure action="restart" delay="10 sec" />
  <onfailure action="restart" delay="30 sec" />
  <onfailure action="none" />
  <logpath>${escapeXml(logDir)}</logpath>
  <log mode="roll-by-size">
    <sizeThreshold>10240</sizeThreshold>
    <keepFiles>5</keepFiles>
  </log>
  <stoptimeout>20 sec</stoptimeout>
</service>
`;
}

function getServiceKind(platform: NodeJS.Platform, scope: ServiceScope): NativeServiceKind {
  if (platform === 'darwin') return 'launchd';
  if (platform === 'linux') return commandExists('systemctl') ? 'systemd' : 'unsupported';
  if (platform === 'win32') return scope === 'system' ? 'windows_service' : 'windows_task';
  return 'unsupported';
}

function getLaunchdDomain(scope: ServiceScope): string {
  if (scope === 'system') return 'system';
  const uid = typeof process.getuid === 'function' ? process.getuid() : 0;
  return `gui/${uid}`;
}

export function getServiceStatus(scope: ServiceScope = 'user'): ServiceStatusReport {
  const platform = process.platform;
  const kind = getServiceKind(platform, scope);
  const unitPath = getServiceUnitPath(platform, scope);
  const installed = Boolean(unitPath && fs.existsSync(unitPath));
  const nodeExecutable = process.execPath;
  const cliEntrypoint = resolveCliEntrypoint();
  const isWsl = detectWsl();
  const lingeringEnabled = platform === 'linux' ? detectSystemdLingering() : null;
  const notes: string[] = [];

  let enabled = false;
  let running = false;

  if (installed && platform === 'darwin') {
    const content = fs.readFileSync(unitPath!, 'utf8');
    enabled = /<key>RunAtLoad<\/key>\s*<true\s*\/>/i.test(content);
    const domain = getLaunchdDomain(scope);
    const res = spawnSync('launchctl', ['print', `${domain}/${SERVICE_ID_MACOS}`], {
      encoding: 'utf8',
      timeout: 4000,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    running = res.status === 0 && /state\s*=\s*running/i.test(res.stdout || '');
    notes.push(
      scope === 'user'
        ? 'User LaunchAgent starts on user login (not pre-login boot).'
        : 'System LaunchDaemon starts on pre-login system boot (requires administrator privileges).',
    );
  } else if (installed && platform === 'linux' && kind === 'systemd') {
    const baseArgs = scope === 'user' ? ['--user'] : [];
    const enRes = spawnSync('systemctl', [...baseArgs, 'is-enabled', SERVICE_NAME_LINUX], {
      encoding: 'utf8',
      timeout: 4000,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    enabled = enRes.status === 0 && enRes.stdout.trim() === 'enabled';
    const actRes = spawnSync('systemctl', [...baseArgs, 'is-active', SERVICE_NAME_LINUX], {
      encoding: 'utf8',
      timeout: 4000,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    running = actRes.status === 0 && actRes.stdout.trim() === 'active';
    if (scope === 'user' && lingeringEnabled === false) {
      notes.push('systemd lingering is disabled; user service stops on logout unless lingering is enabled explicitly.');
    }
    if (isWsl) {
      notes.push('WSL environment detected; ensure systemd is enabled in /etc/wsl.conf if using systemd units.');
    }
  } else if (platform === 'linux' && kind === 'unsupported') {
    notes.push('systemd was not detected; use `connect start --background` for manual background execution.');
  } else if (installed && platform === 'win32' && scope === 'user') {
    const res = spawnSync('schtasks', ['/Query', '/TN', SERVICE_NAME_WINDOWS, '/FO', 'LIST'], {
      encoding: 'utf8',
      timeout: 5000,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    if (res.status === 0) {
      enabled = !/Status:\s*Disabled/i.test(res.stdout || '');
      running = /Status:\s*Running/i.test(res.stdout || '');
    }
    notes.push('User Task Scheduler entry starts on current user logon.');
  } else if (platform === 'win32' && scope === 'system') {
    notes.push('Windows system-boot service requires a service host wrapper such as WinSW and administrator elevation.');
  }

  return {
    platform,
    kind,
    scope,
    serviceName: platform === 'darwin' ? SERVICE_ID_MACOS : platform === 'linux' ? SERVICE_NAME_LINUX : SERVICE_NAME_WINDOWS,
    unitPath,
    installed,
    enabled,
    running,
    autostartSupported: kind !== 'unsupported',
    isWsl,
    lingeringEnabled,
    nodeExecutable,
    cliEntrypoint,
    notes,
  };
}

export function previewServiceDefinition(options: ServiceInstallOptions = {}): string {
  const scope = options.scope ?? 'user';
  const paths = getAppPaths(options.dataDir);
  const resolved = {
    scope,
    nodeExecutable: options.nodeExecutable || process.execPath,
    cliEntrypoint: options.cliEntrypoint || resolveCliEntrypoint(),
    dataDir: paths.root,
    workingDirectory: options.workingDirectory || process.cwd(),
  };

  if (process.platform === 'darwin') {
    return generateMacOsLaunchdPlist({ ...resolved, runAtLoad: options.enable ?? true });
  }
  if (process.platform === 'linux') {
    return generateLinuxSystemdUnit(resolved);
  }
  if (process.platform === 'win32') {
    return scope === 'system'
      ? generateWindowsServiceWinSwXml(resolved)
      : generateWindowsTaskXml({ ...resolved, enabled: options.enable ?? true });
  }
  return '';
}

export function installService(options: ServiceInstallOptions = {}): ServiceActionResult {
  const scope = options.scope ?? 'user';
  const platform = process.platform;
  const kind = getServiceKind(platform, scope);
  const unitPath = getServiceUnitPath(platform, scope);
  const paths = ensureAppDirectories(options.dataDir);
  const enable = options.enable ?? false;
  const start = options.start ?? false;

  if (scope === 'system' && platform !== 'win32' && typeof process.getuid === 'function' && process.getuid() !== 0) {
    return {
      ok: false,
      action: 'install',
      scope,
      kind,
      unitPath,
      requiresElevation: true,
      message: 'Installing a system-boot service requires administrator/root privileges. Use --user for non-privileged setup.',
    };
  }

  if (kind === 'unsupported' || !unitPath) {
    return {
      ok: false,
      action: 'install',
      scope,
      kind,
      unitPath: null,
      message: 'Native background service management is unavailable in this environment.',
      manualInstructions: ['Run `connect start --background` to manage Connect with the runtime supervisor.'],
    };
  }

  const resolved = {
    scope,
    nodeExecutable: options.nodeExecutable || process.execPath,
    cliEntrypoint: options.cliEntrypoint || resolveCliEntrypoint(),
    dataDir: paths.root,
    workingDirectory: options.workingDirectory || process.cwd(),
  };

  fs.mkdirSync(path.dirname(unitPath), { recursive: true });

  if (platform === 'darwin') {
    const plist = generateMacOsLaunchdPlist({ ...resolved, runAtLoad: enable });
    fs.writeFileSync(unitPath, plist, { mode: 0o644 });

    const domain = getLaunchdDomain(scope);
    if (start) {
      spawnSync('launchctl', ['bootout', `${domain}/${SERVICE_ID_MACOS}`], { stdio: 'ignore', timeout: 5000 });
      const boot = spawnSync('launchctl', ['bootstrap', domain, unitPath], { encoding: 'utf8', timeout: 8000 });
      if (boot.status !== 0) {
        return {
          ok: false,
          action: 'install',
          scope,
          kind,
          unitPath,
          message: `Wrote LaunchAgent plist to ${unitPath}, but launchctl bootstrap failed: ${(boot.stderr || boot.stdout || '').trim()}`,
        };
      }
    }

    return {
      ok: true,
      action: 'install',
      scope,
      kind,
      unitPath,
      message: `Installed macOS ${scope === 'user' ? 'LaunchAgent' : 'LaunchDaemon'} at ${unitPath}${enable ? ' (autostart enabled)' : ''}${start ? ' (started)' : ''}.`,
    };
  }

  if (platform === 'linux') {
    const unit = generateLinuxSystemdUnit(resolved);
    fs.writeFileSync(unitPath, unit, { mode: 0o644 });
    const baseArgs = scope === 'user' ? ['--user'] : [];
    spawnSync('systemctl', [...baseArgs, 'daemon-reload'], { stdio: 'ignore', timeout: 6000 });
    if (enable) {
      spawnSync('systemctl', [...baseArgs, 'enable', SERVICE_NAME_LINUX], { stdio: 'ignore', timeout: 6000 });
    }
    if (start) {
      spawnSync('systemctl', [...baseArgs, 'start', SERVICE_NAME_LINUX], { stdio: 'ignore', timeout: 8000 });
    }
    return {
      ok: true,
      action: 'install',
      scope,
      kind,
      unitPath,
      message: `Installed Linux systemd ${scope} unit at ${unitPath}.`,
    };
  }

  // Windows
  if (scope === 'system') {
    const xml = generateWindowsServiceWinSwXml(resolved);
    fs.writeFileSync(unitPath, xml, 'utf8');
    return {
      ok: true,
      action: 'install',
      scope,
      kind,
      unitPath,
      requiresElevation: true,
      message: `Generated WinSW Windows Service configuration at ${unitPath}. Register with WinSW from an elevated shell.`,
    };
  }

  const xml = generateWindowsTaskXml({ ...resolved, enabled: enable });
  fs.writeFileSync(unitPath, xml, 'utf16le');
  const reg = spawnSync('schtasks', ['/Create', '/TN', SERVICE_NAME_WINDOWS, '/XML', unitPath, '/F'], {
    encoding: 'utf8',
    timeout: 8000,
  });
  if (reg.status !== 0) {
    return {
      ok: false,
      action: 'install',
      scope,
      kind,
      unitPath,
      message: `Failed to register Windows Scheduled Task: ${(reg.stderr || reg.stdout || '').trim()}`,
    };
  }
  if (start) {
    spawnSync('schtasks', ['/Run', '/TN', SERVICE_NAME_WINDOWS], { stdio: 'ignore', timeout: 5000 });
  }
  return {
    ok: true,
    action: 'install',
    scope,
    kind,
    unitPath,
    message: `Registered Windows Task Scheduler entry "${SERVICE_NAME_WINDOWS}".`,
  };
}

export function uninstallService(scope: ServiceScope = 'user'): ServiceActionResult {
  const platform = process.platform;
  const kind = getServiceKind(platform, scope);
  const unitPath = getServiceUnitPath(platform, scope);

  if (platform === 'darwin' && unitPath) {
    const domain = getLaunchdDomain(scope);
    spawnSync('launchctl', ['bootout', `${domain}/${SERVICE_ID_MACOS}`], { stdio: 'ignore', timeout: 5000 });
    if (fs.existsSync(unitPath)) fs.rmSync(unitPath, { force: true });
    return { ok: true, action: 'uninstall', scope, kind, unitPath, message: `Removed macOS service (${unitPath}).` };
  }
  if (platform === 'linux' && kind === 'systemd' && unitPath) {
    const baseArgs = scope === 'user' ? ['--user'] : [];
    spawnSync('systemctl', [...baseArgs, 'disable', '--now', SERVICE_NAME_LINUX], { stdio: 'ignore', timeout: 8000 });
    if (fs.existsSync(unitPath)) fs.rmSync(unitPath, { force: true });
    spawnSync('systemctl', [...baseArgs, 'daemon-reload'], { stdio: 'ignore', timeout: 6000 });
    return { ok: true, action: 'uninstall', scope, kind, unitPath, message: `Removed Linux systemd service (${unitPath}).` };
  }
  if (platform === 'win32' && scope === 'user') {
    spawnSync('schtasks', ['/Delete', '/TN', SERVICE_NAME_WINDOWS, '/F'], { stdio: 'ignore', timeout: 6000 });
    if (unitPath && fs.existsSync(unitPath)) fs.rmSync(unitPath, { force: true });
    return { ok: true, action: 'uninstall', scope, kind, unitPath, message: `Removed Windows Scheduled Task "${SERVICE_NAME_WINDOWS}".` };
  }
  return {
    ok: false,
    action: 'uninstall',
    scope,
    kind,
    unitPath,
    message: 'Automatic service uninstallation is not supported for this platform/scope.',
  };
}

export function controlService(
  action: 'start' | 'stop' | 'restart' | 'enable' | 'disable',
  scope: ServiceScope = 'user',
): ServiceActionResult {
  const platform = process.platform;
  const kind = getServiceKind(platform, scope);
  const unitPath = getServiceUnitPath(platform, scope);

  if (!unitPath || !fs.existsSync(unitPath)) {
    return {
      ok: false,
      action,
      scope,
      kind,
      unitPath,
      message: `Service is not installed for scope "${scope}". Run \`connect service install --${scope}\` first.`,
    };
  }

  if (platform === 'darwin') {
    const domain = getLaunchdDomain(scope);
    if (action === 'enable' || action === 'disable') {
      const content = fs.readFileSync(unitPath, 'utf8');
      const updated = content.replace(
        /<key>RunAtLoad<\/key>\s*<(?:true|false)\s*\/>/i,
        `<key>RunAtLoad</key>\n  <${action === 'enable' ? 'true' : 'false'}/>`,
      );
      fs.writeFileSync(unitPath, updated, { mode: 0o644 });
      return {
        ok: true,
        action,
        scope,
        kind,
        unitPath,
        message: `${action === 'enable' ? 'Enabled' : 'Disabled'} RunAtLoad in ${unitPath}.`,
      };
    }
    if (action === 'start') {
      const r = spawnSync('launchctl', ['bootstrap', domain, unitPath], { encoding: 'utf8', timeout: 8000 });
      return { ok: r.status === 0, action, scope, kind, unitPath, message: r.status === 0 ? 'Service started.' : (r.stderr || r.stdout || 'Failed to start service.').trim() };
    }
    if (action === 'stop') {
      const r = spawnSync('launchctl', ['bootout', `${domain}/${SERVICE_ID_MACOS}`], { encoding: 'utf8', timeout: 8000 });
      return { ok: r.status === 0, action, scope, kind, unitPath, message: r.status === 0 ? 'Service stopped.' : (r.stderr || r.stdout || 'Failed to stop service.').trim() };
    }
    const r = spawnSync('launchctl', ['kickstart', '-k', `${domain}/${SERVICE_ID_MACOS}`], { encoding: 'utf8', timeout: 8000 });
    return { ok: r.status === 0, action, scope, kind, unitPath, message: r.status === 0 ? 'Service restarted.' : (r.stderr || r.stdout || 'Failed to restart service.').trim() };
  }

  if (platform === 'linux' && kind === 'systemd') {
    const baseArgs = scope === 'user' ? ['--user'] : [];
    const r = spawnSync('systemctl', [...baseArgs, action, SERVICE_NAME_LINUX], { encoding: 'utf8', timeout: 8000 });
    return {
      ok: r.status === 0,
      action,
      scope,
      kind,
      unitPath,
      message: r.status === 0 ? `Executed systemctl ${action} ${SERVICE_NAME_LINUX}.` : (r.stderr || r.stdout || `systemctl ${action} failed.`).trim(),
    };
  }

  if (platform === 'win32' && scope === 'user') {
    let args: string[] = [];
    if (action === 'start' || action === 'restart') args = ['/Run', '/TN', SERVICE_NAME_WINDOWS];
    else if (action === 'stop') args = ['/End', '/TN', SERVICE_NAME_WINDOWS];
    else if (action === 'enable') args = ['/Change', '/TN', SERVICE_NAME_WINDOWS, '/ENABLE'];
    else if (action === 'disable') args = ['/Change', '/TN', SERVICE_NAME_WINDOWS, '/DISABLE'];
    if (action === 'restart') {
      spawnSync('schtasks', ['/End', '/TN', SERVICE_NAME_WINDOWS], { stdio: 'ignore', timeout: 5000 });
    }
    const r = spawnSync('schtasks', args, { encoding: 'utf8', timeout: 8000 });
    return { ok: r.status === 0, action, scope, kind, unitPath, message: r.status === 0 ? `Windows task ${action} succeeded.` : (r.stderr || r.stdout || 'Task operation failed.').trim() };
  }

  return { ok: false, action, scope, kind, unitPath, message: `Unsupported service action "${action}" on this platform/scope.` };
}

export function repairService(scope: ServiceScope = 'user'): ServiceActionResult {
  const status = getServiceStatus(scope);
  if (!status.autostartSupported) {
    return {
      ok: false,
      action: 'repair',
      scope,
      kind: status.kind,
      unitPath: null,
      message: 'Native service manager unavailable on this environment.',
    };
  }
  return installService({
    scope,
    enable: status.enabled,
    start: status.running,
  });
}

export function runServiceDoctor(scope: ServiceScope = 'user'): Array<{
  check: string;
  status: 'PASS' | 'WARNING' | 'ERROR' | 'SKIPPED';
  message: string;
}> {
  const s = getServiceStatus(scope);
  return [
    {
      check: 'service-manager',
      status: s.autostartSupported ? 'PASS' : 'WARNING',
      message: `Detected service manager: ${s.kind} (${s.platform})`,
    },
    {
      check: 'cli-entrypoint',
      status: fs.existsSync(s.cliEntrypoint) ? 'PASS' : 'ERROR',
      message: fs.existsSync(s.cliEntrypoint)
        ? `CLI entrypoint found: ${s.cliEntrypoint}`
        : `CLI entrypoint missing at ${s.cliEntrypoint}. Run \`npm run build\`.`,
    },
    {
      check: 'node-executable',
      status: fs.existsSync(s.nodeExecutable) ? 'PASS' : 'ERROR',
      message: `Node.js binary: ${s.nodeExecutable}`,
    },
    {
      check: 'service-unit',
      status: s.installed ? 'PASS' : 'WARNING',
      message: s.installed
        ? `Installed at ${s.unitPath}`
        : `Not installed for scope "${scope}". Run \`connect service install --${scope}\`.`,
    },
    {
      check: 'autostart',
      status: s.installed ? (s.enabled ? 'PASS' : 'WARNING') : 'SKIPPED',
      message: s.installed
        ? s.enabled
          ? 'Automatic startup is enabled.'
          : 'Automatic startup is disabled.'
        : 'Skipped because service is not installed.',
    },
  ];
}
