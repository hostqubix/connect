import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { APP_NAME, APP_VERSION, DEFAULT_GATEWAY_PORT, DEFAULT_HOST, DEFAULT_WEB_PORT } from '@/config/constants';
import { checkDatabaseIntegrity } from '@/server/database/client';
import { ensureDatabaseReady } from '@/server/database/migrate';
import { runDiagnosticSuite } from '@/server/diagnostics/runner';
import { buildDocsUrl, getDocsConfig } from '@/server/documentation/config';
import { generateDocumentationArtifacts } from '@/server/documentation/generator';
import {
  buildDocsSite,
  cleanDocsArtifacts,
  exportDocsArchive,
  getDocsDeploymentStatus,
  getDocsStatus,
  getOfflineDocsStatus,
  previewDocsStatic,
  runDocsDoctor,
  runScreenshotPipeline,
  serveDocsDev,
} from '@/server/documentation/manager';
import { validateDocumentation } from '@/server/documentation/validator';
import { getMasterKeyStatus, loadOrInitializeMasterKey } from '@/server/encryption/key-store';
import {
  checkGitHubCliAuth,
  discoverGitRepository,
  fastForwardSync,
  listGitHubReleases,
  runGitHubDoctor,
} from '@/server/github/manager';
import {
  cancelJob,
  getQueueStats,
  listJobs,
  purgeJobs,
  retryJob,
  setQueuePaused,
} from '@/server/jobs/queue';
import { detectPlatformCapabilities } from '@/server/platforms';
import {
  buildReleasePlan,
  checkVersionConsistency,
  executeRelease,
  getCanonicalPackageVersion,
  readReleaseState,
  runReleaseDoctor,
} from '@/server/release/manager';
import { type BumpType, type ReleaseChannel } from '@/server/release/versioning';
import {
  isPortListening,
  isRuntimeRunning,
  resolvePackageRoot,
  runSupervisor,
  stopRunningSupervisor,
} from '@/server/runtime/supervisor';
import {
  controlService,
  getServiceStatus,
  installService,
  repairService,
  runServiceDoctor,
  uninstallService,
  type ServiceScope,
} from '@/server/services';
import { ensureAppDirectories, getAppPaths } from '@/server/storage/paths';
import { performFactoryReset } from '@/server/system/reset';
import {
  cancelActiveUpdate,
  checkForUpdates,
  getUpdateLogPath,
  loadUpdateSettings,
  performUpdate,
  readUpdateHistory,
  readUpdateState,
  runUpdateDoctor,
  saveUpdateSettings,
  type UpdateChannel,
} from '@/server/updates/manager';
import { handleToolkitCommand } from './handlers-toolkit';
import { confirmAction, parseArgv, printOutput, statusTag } from './output';
import { CLI_COMMANDS, EXIT_CODES, GLOBAL_OPTIONS, findCommandDef, searchCommandDefs } from './registry';

function openUrlInBrowser(url: string): boolean {
  try {
    const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open';
    const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
    const r = spawnSync(cmd, args, { stdio: 'ignore', timeout: 4000 });
    return r.status === 0;
  } catch {
    return false;
  }
}

function printHelp(topic?: string): void {
  if (topic) {
    const def = findCommandDef(topic);
    if (!def) {
      process.stdout.write(`Unknown command "${topic}". Run \`connect --help\` for available commands.\n`);
      process.exitCode = 2;
      return;
    }
    process.stdout.write(
      [
        `connect ${def.name} — ${def.description}`,
        '',
        `Syntax:      ${def.syntax}`,
        `Group:       ${def.group}`,
        `Platforms:   ${def.platforms.join(', ')}`,
        `Permissions: ${def.permissions}`,
        `JSON output: ${def.jsonSupport ? 'supported (--json)' : 'no'}`,
        '',
        ...(def.options?.length
          ? ['Options:', ...def.options.map((o) => `  ${o.flag.padEnd(28)} ${o.description}`), '']
          : []),
        'Examples:',
        ...def.examples.map((e) => `  ${e}`),
        '',
        `Documentation: ${buildDocsUrl(def.docsPath)}`,
        '',
      ].join('\n'),
    );
    return;
  }

  const groups = new Map<string, typeof CLI_COMMANDS>();
  for (const c of CLI_COMMANDS) {
    const list = groups.get(c.group) ?? [];
    list.push(c);
    groups.set(c.group, list);
  }

  const lines: string[] = [
    `HostQubix ${APP_NAME} CLI v${APP_VERSION}`,
    'The all-in-one local development control center.',
    '',
    'Usage: connect <command> [options]',
    '',
    'Quick Start:',
    '  connect doctor                Run environment & runtime health checks',
    '  connect start                 Start Web dashboard, Worker, and Gateway',
    '  connect service install --user --enable --start',
    '  connect docs                  Open documentation website',
    '',
    'Global Options:',
    ...GLOBAL_OPTIONS.map((o) => `  ${o.flag.padEnd(22)} ${o.description}`),
    '',
    'Command Groups:',
    ...Array.from(groups.entries()).map(
      ([g, cmds]) => `  ${g.padEnd(16)} ${cmds.map((c) => c.name).slice(0, 6).join(', ')}${cmds.length > 6 ? ', ...' : ''}`,
    ),
    '',
    `Run \`connect help <command>\` for detailed usage.`,
    `Documentation: ${buildDocsUrl()}`,
    '',
  ];
  process.stdout.write(lines.join('\n'));
}

function generateCompletion(shell: string): string {
  const names = CLI_COMMANDS.map((c) => c.name.split(' ')[0]!);
  const unique = Array.from(new Set(names)).sort();
  if (shell === 'bash') {
    return `_connect_completions() {\n  local cur="\${COMP_WORDS[COMP_CWORD]}"\n  COMPREPLY=( $(compgen -W "${unique.join(' ')}" -- "$cur") )\n}\ncomplete -F _connect_completions connect\n`;
  }
  if (shell === 'zsh') {
    return `#compdef connect\n_connect() {\n  local -a cmds\n  cmds=(${unique.map((n) => `'${n}'`).join(' ')})\n  _describe 'command' cmds\n}\n_connect\n`;
  }
  if (shell === 'fish') {
    return unique.map((n) => `complete -c connect -f -a "${n}"`).join('\n') + '\n';
  }
  if (shell === 'powershell') {
    return `Register-ArgumentCompleter -Native -CommandName connect -ScriptBlock {\n  param($wordToComplete)\n  @(${unique.map((n) => `'${n}'`).join(', ')}) | Where-Object { $_ -like "$wordToComplete*" }\n}\n`;
  }
  throw new Error(`Unsupported shell "${shell}". Use bash, zsh, fish, or powershell.`);
}

async function main() {
  const { positionals, flags } = parseArgv(process.argv.slice(2));

  if (typeof flags.config === 'string' && flags.config.trim()) {
    process.env.CONNECT_HOME = path.resolve(flags.config);
    process.env.CONNECT_DATA_DIR = path.resolve(flags.config);
  }

  if (flags.version && positionals.length === 0) {
    printOutput({ name: '@hostqubix/connect', version: APP_VERSION }, `${APP_VERSION}`, flags);
    return;
  }

  const cmd = positionals[0];
  const sub = positionals[1];
  const rest = positionals.slice(2);

  if (!cmd || cmd === 'help' || (flags.help && cmd !== 'docs')) {
    printHelp(cmd === 'help' ? positionals.slice(1).join(' ') : cmd && cmd !== 'help' ? `${cmd}${sub ? ` ${sub}` : ''}` : undefined);
    return;
  }

  const scope: ServiceScope = flags.system ? 'system' : 'user';

  // INIT
  if (cmd === 'init') {
    const paths = ensureAppDirectories();
    const key = loadOrInitializeMasterKey(paths.root);
    ensureDatabaseReady();
    printOutput(
      { initialized: true, dataDir: paths.root, databaseFile: paths.databaseFile, keyId: key.keyId, keySource: key.source },
      `Initialized HostQubix Connect\n  Data directory: ${paths.root}\n  Database:       ${paths.databaseFile}\n  Master key:     ${key.keyId} (${key.source})`,
      flags,
    );
    return;
  }

  // RUNTIME (internal supervisor)
  if (cmd === 'runtime' && sub === 'run') {
    const port = typeof flags.port === 'string' ? Number(flags.port) : undefined;
    await runSupervisor({ webPort: port });
    return;
  }

  // START
  if (cmd === 'start') {
    const host = process.env.HOSTQUBIX_HOST || DEFAULT_HOST;
    const webPort = typeof flags.port === 'string' ? Number(flags.port) : Number(process.env.HOSTQUBIX_WEB_PORT || DEFAULT_WEB_PORT);
    const gatewayPort = Number(process.env.HOSTQUBIX_GATEWAY_PORT || DEFAULT_GATEWAY_PORT);

    if (flags.foreground) {
      await runSupervisor({ host, webPort, gatewayPort });
      return;
    }

    const svc = getServiceStatus('user');
    if (svc.installed && !flags.background) {
      const r = controlService('start', 'user');
      printOutput(r, r.message, flags);
      if (!r.ok) process.exitCode = 1;
      return;
    }

    const running = isRuntimeRunning();
    if (running.running) {
      const url = `http://${running.meta?.host ?? host}:${running.meta?.webPort ?? webPort}`;
      printOutput({ running: true, alreadyRunning: true, url, pid: running.meta?.supervisorPid }, `Connect is already running at ${url} (PID ${running.meta?.supervisorPid}).`, flags);
      return;
    }

    const webBusy = await isPortListening(host, webPort);
    if (webBusy) {
      process.stderr.write(`Port ${webPort} is already in use. Specify --port <port> or stop the conflicting process.\n`);
      process.exitCode = 1;
      return;
    }

    const paths = ensureAppDirectories();
    const cliEntry = path.resolve(__dirname, 'index.js');
    const logFd = fs.openSync(path.join(paths.logsDir, 'supervisor-bootstrap.log'), 'a', 0o600);
    const child = spawn(process.execPath, [cliEntry, 'runtime', 'run', '--port', String(webPort)], {
      cwd: resolvePackageRoot(),
      detached: true,
      shell: false,
      stdio: ['ignore', logFd, logFd],
      env: { ...process.env, CONNECT_HOME: paths.root, HOSTQUBIX_WEB_PORT: String(webPort) },
    });
    fs.closeSync(logFd);
    child.unref();

    let ready = false;
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setTimeout(r, 300));
      if (await isPortListening(host, webPort)) {
        ready = true;
        break;
      }
    }

    const url = `http://${host}:${webPort}`;
    printOutput(
      { started: true, ready, pid: child.pid, url, gatewayUrl: `http://${host}:${gatewayPort}` },
      `HostQubix Connect started (PID ${child.pid})\n  Dashboard: ${url}\n  Gateway:   http://${host}:${gatewayPort}\n  Ready:     ${ready ? 'yes' : 'still starting (check `connect status`)'}`,
      flags,
    );
    if (!flags['no-browser'] && ready && process.stdout.isTTY) {
      openUrlInBrowser(url);
    }
    return;
  }

  // STOP
  if (cmd === 'stop') {
    const svc = getServiceStatus('user');
    if (svc.running) {
      const r = controlService('stop', 'user');
      printOutput(r, r.message, flags);
      return;
    }
    const timeoutSec = typeof flags.timeout === 'string' ? Number(flags.timeout) : 15;
    const res = await stopRunningSupervisor({ timeoutMs: timeoutSec * 1000, force: Boolean(flags.force) });
    printOutput(res, res.message, flags);
    if (!res.stopped) process.exitCode = 1;
    return;
  }

  // RESTART
  if (cmd === 'restart') {
    const svc = getServiceStatus('user');
    if (svc.installed && svc.running) {
      const r = controlService('restart', 'user');
      printOutput(r, r.message, flags);
      return;
    }
    await stopRunningSupervisor({ timeoutMs: 15_000 });
    const paths = ensureAppDirectories();
    const cliEntry = path.resolve(__dirname, 'index.js');
    const child = spawn(process.execPath, [cliEntry, 'runtime', 'run'], {
      cwd: resolvePackageRoot(),
      detached: true,
      stdio: 'ignore',
      shell: false,
      env: { ...process.env, CONNECT_HOME: paths.root },
    });
    child.unref();
    printOutput({ restarted: true, pid: child.pid }, `Restarted Connect supervisor (PID ${child.pid}).`, flags);
    return;
  }

  // STATUS
  if (cmd === 'status') {
    const paths = getAppPaths();
    const runtime = isRuntimeRunning(paths.root);
    const svc = getServiceStatus('user');
    let queueStats = null;
    let dbHealth = 'unknown';
    try {
      const { sqlite } = ensureDatabaseReady();
      dbHealth = checkDatabaseIntegrity(sqlite).result;
      queueStats = getQueueStats();
    } catch {
      dbHealth = 'uninitialized';
    }
    const payload = {
      installedVersion: APP_VERSION,
      runningVersion: runtime.meta?.version ?? null,
      runtimeState: runtime.running ? runtime.meta?.status ?? 'running' : 'stopped',
      supervisorPid: runtime.running ? runtime.meta?.supervisorPid ?? null : null,
      dashboardUrl: `http://${runtime.meta?.host ?? DEFAULT_HOST}:${runtime.meta?.webPort ?? DEFAULT_WEB_PORT}`,
      gatewayUrl: `http://${runtime.meta?.host ?? DEFAULT_HOST}:${runtime.meta?.gatewayPort ?? DEFAULT_GATEWAY_PORT}`,
      service: { kind: svc.kind, installed: svc.installed, enabled: svc.enabled, running: svc.running },
      components: runtime.meta?.components ?? null,
      queue: queueStats,
      databaseHealth: dbHealth,
      dataDir: paths.root,
      logDir: paths.logsDir,
      memoryMb: Number((process.memoryUsage().rss / (1024 * 1024)).toFixed(1)),
    };
    const text = [
      `HostQubix Connect v${APP_VERSION}`,
      `  Runtime:    ${payload.runtimeState}${payload.supervisorPid ? ` (PID ${payload.supervisorPid})` : ''}`,
      `  Dashboard:  ${payload.dashboardUrl}`,
      `  Gateway:    ${payload.gatewayUrl}`,
      `  Service:    ${svc.kind} (${svc.installed ? `installed, autostart=${svc.enabled}, running=${svc.running}` : 'not installed'})`,
      `  Database:   ${dbHealth}`,
      `  Queue:      ${queueStats ? `pending=${queueStats.counts.pending}, failed=${queueStats.counts.failed}, paused=${queueStats.paused}` : 'unavailable'}`,
      `  Data Dir:   ${paths.root}`,
      `  Logs Dir:   ${paths.logsDir}`,
    ].join('\n');
    printOutput(payload, text, flags);
    return;
  }

  // DOCTOR
  if (cmd === 'doctor') {
    const paths = flags.fix ? ensureAppDirectories() : getAppPaths();
    if (flags.fix) {
      loadOrInitializeMasterKey(paths.root);
      ensureDatabaseReady();
    }
    const caps = detectPlatformCapabilities(paths.root);
    const key = getMasterKeyStatus(paths.root);
    const svcChecks = runServiceDoctor('user');
    const results = await runDiagnosticSuite();
    const checks = [
      { check: 'node', status: Number(process.versions.node.split('.')[0]) >= 24 ? 'PASS' : 'ERROR', message: `Node.js ${process.version} (${caps.osName}/${caps.arch})` },
      { check: 'data-dir', status: fs.existsSync(paths.root) ? 'PASS' : 'WARNING', message: paths.root },
      { check: 'master-key', status: key.initialized ? 'PASS' : 'WARNING', message: key.initialized ? `${key.keyId} (${key.source})` : 'Not initialized yet (run `connect init`)' },
      ...svcChecks,
      ...results.map((r) => ({ check: r.checkType, status: r.status === 'pass' ? 'PASS' : r.status === 'warn' ? 'WARNING' : 'ERROR', message: `${r.summary} (${r.durationMs}ms)` })),
    ];
    printOutput(
      { platform: caps, checks },
      `=== HostQubix Connect Doctor (v${APP_VERSION}) ===\n` +
        checks.map((c) => `${statusTag(c.status)} ${c.check.padEnd(18)} ${c.message}`).join('\n'),
      flags,
    );
    if (checks.some((c) => c.status === 'ERROR')) process.exitCode = 3;
    return;
  }

  // OPEN
  if (cmd === 'open') {
    const url = `http://${process.env.HOSTQUBIX_HOST || DEFAULT_HOST}:${process.env.HOSTQUBIX_WEB_PORT || DEFAULT_WEB_PORT}`;
    const opened = openUrlInBrowser(url);
    printOutput({ url, opened }, opened ? `Opened ${url}` : `Open in browser: ${url}`, flags);
    return;
  }

  // INFO
  if (cmd === 'info') {
    const paths = getAppPaths();
    const caps = detectPlatformCapabilities(paths.root);
    const info = {
      product: `HostQubix ${APP_NAME}`,
      package: '@hostqubix/connect',
      version: APP_VERSION,
      platform: `${caps.osName} (${caps.platform}/${caps.arch})`,
      node: caps.nodeVersion,
      serviceManager: caps.serviceManager,
      dataDir: paths.root,
      configDir: paths.configDir,
      logsDir: paths.logsDir,
      docsUrl: buildDocsUrl(),
      hostname: os.hostname(),
    };
    printOutput(info, Object.entries(info).map(([k, v]) => `${k.padEnd(16)}: ${v}`).join('\n'), flags);
    return;
  }

  // LOGS
  if (cmd === 'logs') {
    const paths = getAppPaths();
    const component = typeof flags.component === 'string' ? flags.component : 'worker';
    const linesCount = typeof flags.lines === 'string' ? Number(flags.lines) : 100;
    const candidate = path.join(paths.logsDir, `${component}.log`);
    if (!fs.existsSync(candidate)) {
      const available = fs.existsSync(paths.logsDir) ? fs.readdirSync(paths.logsDir) : [];
      process.stdout.write(`Log file not found: ${candidate}\nAvailable logs: ${available.join(', ') || '(none)'}\n`);
      return;
    }
    const content = fs.readFileSync(candidate, 'utf8').split(/\r?\n/);
    const tail = content.slice(-linesCount).join('\n');
    process.stdout.write(`${tail}\n`);
    return;
  }

  // CONFIG
  if (cmd === 'config') {
    const paths = getAppPaths();
    if (sub === 'path') {
      printOutput({ configDir: paths.configDir, dataDir: paths.root }, paths.configDir, flags);
      return;
    }
    printOutput(
      { paths, ports: { web: DEFAULT_WEB_PORT, gateway: DEFAULT_GATEWAY_PORT, host: DEFAULT_HOST }, updates: loadUpdateSettings(paths.root) },
      JSON.stringify({ paths, ports: { web: DEFAULT_WEB_PORT, gateway: DEFAULT_GATEWAY_PORT }, updates: loadUpdateSettings(paths.root) }, null, 2),
      flags,
    );
    return;
  }

  // RESET
  if (cmd === 'reset') {
    const ok = await confirmAction('Factory reset all local Connect data? (Your project source code is never deleted)', Boolean(flags.yes));
    if (!ok) {
      process.stdout.write('Cancelled.\n');
      return;
    }
    await performFactoryReset({ stopProcesses: true });
    process.stdout.write('Connect local data has been reset.\n');
    return;
  }

  // UNINSTALL
  if (cmd === 'uninstall') {
    const purge = Boolean(flags['purge-data']);
    const msg = purge
      ? 'Stop Connect, remove services, AND purge all local data?'
      : 'Stop Connect and remove native service registration? (User data will be preserved)';
    const ok = await confirmAction(msg, Boolean(flags.yes));
    if (!ok) return;
    await stopRunningSupervisor({ timeoutMs: 10_000 });
    uninstallService('user');
    if (purge) {
      const root = getAppPaths().root;
      if (fs.existsSync(root)) fs.rmSync(root, { recursive: true, force: true });
    }
    printOutput(
      { uninstalled: true, purgedData: purge },
      `Uninstalled Connect services${purge ? ' and purged local data' : ' (user data preserved)'}.\nTo remove the global package: npm uninstall -g @hostqubix/connect`,
      flags,
    );
    return;
  }

  // COMPLETION
  if (cmd === 'completion') {
    const shell = sub || 'zsh';
    process.stdout.write(generateCompletion(shell));
    return;
  }

  // SERVICE
  if (cmd === 'service') {
    if (!sub || sub === 'status') {
      const s = getServiceStatus(scope);
      printOutput(s, `${s.serviceName} (${s.kind}, ${s.scope})\n  Installed: ${s.installed}\n  Enabled:   ${s.enabled}\n  Running:   ${s.running}\n  Unit:      ${s.unitPath ?? 'n/a'}\n${s.notes.map((n) => `  Note:      ${n}`).join('\n')}`, flags);
      return;
    }
    if (sub === 'install') {
      const r = installService({ scope, enable: Boolean(flags.enable), start: Boolean(flags.start) });
      printOutput(r, r.message, flags);
      if (!r.ok) process.exitCode = r.requiresElevation ? 4 : 1;
      return;
    }
    if (sub === 'uninstall') {
      const r = uninstallService(scope);
      printOutput(r, r.message, flags);
      if (!r.ok) process.exitCode = 1;
      return;
    }
    if (sub === 'repair') {
      const r = repairService(scope);
      printOutput(r, r.message, flags);
      if (!r.ok) process.exitCode = 1;
      return;
    }
    if (sub === 'doctor') {
      const checks = runServiceDoctor(scope);
      printOutput({ checks }, checks.map((c) => `${statusTag(c.status)} ${c.check.padEnd(18)} ${c.message}`).join('\n'), flags);
      return;
    }
    if (sub === 'logs') {
      const logPath = path.join(getAppPaths().logsDir, 'service-out.log');
      if (!fs.existsSync(logPath)) {
        process.stdout.write(`No service logs yet at ${logPath}\n`);
        return;
      }
      process.stdout.write(`${fs.readFileSync(logPath, 'utf8').split(/\r?\n/).slice(-100).join('\n')}\n`);
      return;
    }
    if (['start', 'stop', 'restart', 'enable', 'disable'].includes(sub)) {
      const r = controlService(sub as 'start' | 'stop' | 'restart' | 'enable' | 'disable', scope);
      printOutput(r, r.message, flags);
      if (!r.ok) process.exitCode = 1;
      return;
    }
  }

  // AUTOSTART
  if (cmd === 'autostart') {
    if (!sub || sub === 'status') {
      const s = getServiceStatus(scope);
      printOutput({ enabled: s.enabled, installed: s.installed, kind: s.kind, scope }, `Autostart (${s.kind}/${scope}): ${s.enabled ? 'ENABLED' : 'DISABLED'} (installed=${s.installed})`, flags);
      return;
    }
    if (sub === 'enable') {
      const s = getServiceStatus(scope);
      const r = s.installed ? controlService('enable', scope) : installService({ scope, enable: true, start: false });
      printOutput(r, r.message, flags);
      if (!r.ok) process.exitCode = 1;
      return;
    }
    if (sub === 'disable') {
      const r = controlService('disable', scope);
      printOutput(r, r.message, flags);
      if (!r.ok) process.exitCode = 1;
      return;
    }
  }

  // UPDATE ALIASES
  if (cmd === 'check-update') {
    const ch = typeof flags.channel === 'string' ? (flags.channel as UpdateChannel) : undefined;
    const r = await checkForUpdates({ channel: ch });
    printOutput(r, r.message, flags);
    if (!r.checkedLive) process.exitCode = 1;
    return;
  }

  if (cmd === 'updates') {
    const state = readUpdateState();
    const settings = loadUpdateSettings();
    const data = {
      installedVersion: APP_VERSION,
      settings,
      lastState: state ?? { phase: 'IDLE' },
      commands: ['connect update', 'connect update --check', 'connect update status', 'connect update history', 'connect update doctor'],
    };
    const text = [
      `HostQubix Connect Updates (installed: ${APP_VERSION})`,
      `  Policy:     ${settings.policy} (channel: ${settings.channel})`,
      `  Last state: ${state ? `${state.phase} (${state.fromVersion} -> ${state.targetVersion ?? 'n/a'})` : 'IDLE'}`,
      '',
      'Commands: connect update, connect update --check, connect update status, connect update history, connect update doctor',
    ].join('\n');
    printOutput(data, text, flags);
    return;
  }

  // UPDATE
  if (cmd === 'update') {
    if (sub === 'settings') {
      const s = loadUpdateSettings();
      printOutput(s, JSON.stringify(s, null, 2), flags);
      return;
    }
    if (sub === 'enable' || sub === 'disable') {
      const cur = loadUpdateSettings();
      const next = { ...cur, policy: sub === 'enable' ? ('notify' as const) : ('disabled' as const) };
      saveUpdateSettings(next);
      printOutput(next, `Update policy set to: ${next.policy}`, flags);
      return;
    }
    if (sub === 'status') {
      const state = readUpdateState();
      if (!state) {
        printOutput({ phase: 'IDLE', installedVersion: APP_VERSION }, `No update state recorded. Installed version: ${APP_VERSION}`, flags);
        return;
      }
      const lines = [
        `Update ID:         ${state.updateId}`,
        `Phase:             ${state.phase} (${state.progressPercent}%)`,
        `From version:      ${state.fromVersion}`,
        `Target version:    ${state.targetVersion ?? 'n/a'}`,
        `Installed version: ${state.installedVersion ?? APP_VERSION}`,
        ...(state.backupPath ? [`Backup path:       ${state.backupPath}`] : []),
        ...(state.verification ? [`Verified CLI:      ${state.verification.cliVersion ?? 'n/a'} (${state.verification.cliEntrypoint ?? 'n/a'})`] : []),
        ...(state.verification?.shadowedWarning ? [`WARNING:           ${state.verification.shadowedWarning}`] : []),
        ...(state.error ? [`Error:             ${state.error}`] : []),
        ...(state.recoveryInstructions ? [`Recovery:          ${state.recoveryInstructions}`] : []),
      ];
      printOutput(state, lines.join('\n'), flags);
      return;
    }
    if (sub === 'history') {
      const history = readUpdateHistory();
      printOutput(
        { history },
        history.length === 0
          ? 'No update history recorded.'
          : history.map((h) => `- ${h.startedAt}  ${h.phase.padEnd(11)} ${h.fromVersion} -> ${h.targetVersion ?? 'n/a'}`).join('\n'),
        flags,
      );
      return;
    }
    if (sub === 'logs') {
      const logFile = getUpdateLogPath();
      if (!fs.existsSync(logFile)) {
        process.stdout.write(`No updater logs found at ${logFile}\n`);
        return;
      }
      const lines = fs.readFileSync(logFile, 'utf8').split(/\r?\n/);
      process.stdout.write(`${lines.slice(-100).join('\n')}\n`);
      return;
    }
    if (sub === 'cancel') {
      const r = cancelActiveUpdate();
      printOutput(r, r.message, flags);
      return;
    }
    if (sub === 'rollback') {
      const state = readUpdateState();
      if (!state?.fromVersion || state.fromVersion === APP_VERSION) {
        printOutput({ ok: false, message: 'No previous version available to roll back to.' }, 'No previous version recorded for rollback.', flags);
        return;
      }
      const ok = await confirmAction(`Roll back @hostqubix/connect from ${APP_VERSION} to ${state.fromVersion}?`, Boolean(flags.yes));
      if (!ok) return;
      const r = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['install', '-g', `@hostqubix/connect@${state.fromVersion}`], { stdio: 'inherit' });
      process.exitCode = r.status ?? 1;
      return;
    }
    if (sub === 'resume' || sub === 'retry') {
      const state = readUpdateState();
      if (!state?.targetVersion) {
        printOutput({ ok: false, message: 'No interrupted or failed update to retry.' }, 'No interrupted or failed update to retry.', flags);
        return;
      }
      cancelActiveUpdate();
      const r = await performUpdate({ targetVersion: state.targetVersion, channel: state.channel });
      printOutput(r, r.message, flags);
      if (!r.ok) process.exitCode = 1;
      return;
    }
    if (sub === 'doctor') {
      const checks = runUpdateDoctor();
      printOutput({ checks }, checks.map((c) => `${statusTag(c.status)} ${c.check.padEnd(20)} ${c.message}`).join('\n'), flags);
      if (checks.some((c) => c.status === 'ERROR')) process.exitCode = 3;
      return;
    }
    if (flags.check) {
      const ch = typeof flags.channel === 'string' ? (flags.channel as UpdateChannel) : undefined;
      const r = await checkForUpdates({ channel: ch });
      printOutput(r, r.message, flags);
      if (!r.checkedLive) process.exitCode = 1;
      return;
    }
    const ch = typeof flags.channel === 'string' ? (flags.channel as UpdateChannel) : undefined;
    const ver = typeof flags.version === 'string' ? flags.version : undefined;
    const r = await performUpdate({ channel: ch, targetVersion: ver, dryRun: Boolean(flags['dry-run']) });
    printOutput(r, r.message, flags);
    if (!r.ok) process.exitCode = 1;
    return;
  }

  // QUEUE
  if (cmd === 'queue') {
    if (!sub || sub === 'status') {
      const s = getQueueStats();
      printOutput(s, `Queue paused: ${s.paused}\nTotal jobs: ${s.total}\n${Object.entries(s.counts).map(([k, v]) => `  ${k.padEnd(12)}: ${v}`).join('\n')}`, flags);
      return;
    }
    if (sub === 'list' || sub === 'failed') {
      const rows = listJobs({ status: sub === 'failed' ? 'failed' : typeof flags.status === 'string' ? flags.status : undefined });
      printOutput({ jobs: rows }, rows.length === 0 ? 'No matching jobs.' : rows.map((j) => `- ${String(j.id)} [${String(j.status)}] ${String(j.job_type)}`).join('\n'), flags);
      return;
    }
    if (sub === 'pause' || sub === 'resume') {
      setQueuePaused(sub === 'pause');
      printOutput({ paused: sub === 'pause' }, `Queue ${sub}d.`, flags);
      return;
    }
    if (sub === 'retry') {
      const ok = retryJob(rest[0] || '');
      printOutput({ retried: ok }, ok ? `Job ${rest[0]} queued for retry.` : `Job ${rest[0]} could not be retried.`, flags);
      return;
    }
    if (sub === 'cancel') {
      const ok = cancelJob(rest[0] || '');
      printOutput({ cancelled: ok }, ok ? `Job ${rest[0]} cancelled.` : `Job ${rest[0]} could not be cancelled.`, flags);
      return;
    }
    if (sub === 'purge') {
      const ok = await confirmAction('Purge completed and cancelled jobs?', Boolean(flags.yes));
      if (!ok) return;
      const count = purgeJobs();
      printOutput({ purged: count }, `Purged ${count} job(s).`, flags);
      return;
    }
  }

  // GITHUB
  if (cmd === 'github') {
    if (!sub || sub === 'status' || sub === 'info') {
      const info = discoverGitRepository();
      printOutput(
        info,
        [
          `Repository: ${info.owner ?? '?'}/${info.repo ?? '?'} (official=${info.isOfficialHostQubixConnect})`,
          `Root:       ${info.root ?? 'not a git repo'}`,
          `Branch:     ${info.branch ?? 'n/a'} (ahead=${info.ahead}, behind=${info.behind})`,
          `Clean:      ${info.clean}`,
          `Version:    ${info.packageVersion ?? 'n/a'}`,
          `GitHub CLI: ${info.ghCliInstalled ? (info.ghAuthenticated ? `authenticated (${info.ghUser})` : 'not authenticated') : 'not installed'}`,
        ].join('\n'),
        flags,
      );
      return;
    }
    if (sub === 'auth') {
      const auth = checkGitHubCliAuth();
      printOutput(auth, auth.details, flags);
      if (!auth.installed) process.exitCode = 5;
      return;
    }
    if (sub === 'sync' || sub === 'pull') {
      const r = fastForwardSync();
      printOutput(r, r.message, flags);
      if (!r.ok) process.exitCode = 1;
      return;
    }
    if (sub === 'releases') {
      const r = listGitHubReleases();
      printOutput(r, r.ok ? r.releases.map((x) => `- ${x.tagName} ${x.name}`).join('\n') || 'No releases.' : r.error || 'Failed', flags);
      return;
    }
    if (sub === 'tags') {
      const info = discoverGitRepository();
      printOutput({ tags: info.localTags }, info.localTags.join('\n') || 'No local tags.', flags);
      return;
    }
    if (sub === 'branches') {
      const r = spawnSync('git', ['branch', '-a'], { encoding: 'utf8' });
      printOutput({ branches: (r.stdout || '').trim().split(/\r?\n/) }, (r.stdout || '').trim(), flags);
      return;
    }
    if (sub === 'doctor') {
      const checks = runGitHubDoctor();
      printOutput({ checks }, checks.map((c) => `${statusTag(c.status)} ${c.check.padEnd(18)} ${c.message}`).join('\n'), flags);
      return;
    }
    if (sub === 'push') {
      printOutput({ ok: false, message: 'Use `git push` or `connect release` for authorized pushes.' }, 'Direct push requires explicit maintainer review via `git push`.', flags);
      return;
    }
  }

  // RELEASE
  if (cmd === 'release') {
    const channel: ReleaseChannel | undefined = flags.alpha
      ? 'alpha'
      : flags.beta
        ? 'beta'
        : flags.rc
          ? 'rc'
          : flags.stable
            ? 'stable'
            : undefined;
    const bump: BumpType | undefined = flags.major ? 'major' : flags.minor ? 'minor' : flags.patch ? 'patch' : undefined;
    const explicitVersion = typeof flags.version === 'string' ? flags.version : undefined;

    if (sub === 'current') {
      const v = getCanonicalPackageVersion();
      printOutput({ version: v }, v, flags);
      return;
    }
    if (sub === 'check') {
      const consistency = checkVersionConsistency();
      const doctor = runReleaseDoctor();
      printOutput(
        { consistency, doctor },
        `Canonical version: ${consistency.canonicalVersion}\nConsistent: ${consistency.consistent}\n` +
          doctor.map((c) => `${statusTag(c.status)} ${c.check.padEnd(24)} ${c.message}`).join('\n'),
        flags,
      );
      return;
    }
    if (sub === 'next') {
      const plan = buildReleasePlan({ channel, bump, explicitVersion });
      printOutput({ current: plan.currentVersion, next: plan.nextVersion, tag: plan.tag, distTag: plan.distTag }, `${plan.currentVersion} -> ${plan.nextVersion} (tag: ${plan.tag}, dist-tag: ${plan.distTag})`, flags);
      return;
    }
    if (sub === 'status' || sub === 'resume') {
      const state = readReleaseState();
      printOutput(state ?? { phase: 'NONE' }, state ? `Release state: ${state.phase} (${state.targetVersion})` : 'No active or incomplete release state.', flags);
      return;
    }
    if (sub === 'doctor') {
      const checks = runReleaseDoctor();
      printOutput({ checks }, checks.map((c) => `${statusTag(c.status)} ${c.check.padEnd(24)} ${c.message}`).join('\n'), flags);
      return;
    }
    if (sub === 'notes' || sub === 'history') {
      const plan = buildReleasePlan({ channel, bump, explicitVersion });
      printOutput({ changelog: plan.changelogPreview }, plan.changelogPreview, flags);
      return;
    }
    // Default `connect release`: preview plan, and execute only on confirmation or --yes (never on --dry-run)
    const plan = buildReleasePlan({ channel, bump, explicitVersion });
    const summary = [
      `HostQubix Connect Release Plan${flags['dry-run'] ? ' (DRY RUN)' : ''}`,
      '',
      `Previous version: ${plan.currentVersion}`,
      `Next version:     ${plan.nextVersion}`,
      `Channel:          ${plan.channel} (npm dist-tag: ${plan.distTag})`,
      `Git tag:          ${plan.tag}`,
      `Commit message:   ${plan.commitMessage}`,
      '',
      'Destinations:',
      `  GitHub: ${plan.destinations.github}`,
      `  npm:    ${plan.destinations.npm}`,
      `  Docs:   ${plan.destinations.documentation}`,
      '',
      'Quality Gates:',
      ...plan.qualityGates.map((g) => `  ${statusTag(g.status)} ${g.gate.padEnd(22)} ${g.detail}`),
      ...(plan.blockers.length > 0 ? ['', 'Blockers:', ...plan.blockers.map((b) => `  - ${b}`)] : []),
      '',
    ].join('\n');

    if (flags['dry-run']) {
      printOutput(plan, `${summary}Dry run complete. No files were mutated.`, flags);
      return;
    }

    if (plan.blockers.length > 0) {
      printOutput(plan, `${summary}Release blocked by the issues above.`, flags);
      process.exitCode = 3;
      return;
    }

    if (!flags.yes && !process.stdin.isTTY) {
      printOutput(plan, `${summary}Pass --yes to execute this release non-interactively.`, flags);
      return;
    }

    process.stdout.write(`${summary}\n`);
    const ok = await confirmAction(`Execute release ${plan.tag} and push to GitHub?`, Boolean(flags.yes));
    if (!ok) {
      process.stdout.write('Release cancelled.\n');
      return;
    }
    const finalState = executeRelease({ channel, bump, explicitVersion });
    printOutput(finalState, `Release ${finalState.tag} pushed (${finalState.phase}). Monitor GitHub Actions for npm publishing.`, flags);
    return;
  }

  // DOCS
  if (cmd === 'docs') {
    if (!sub || sub === 'open') {
      const page = rest[0] || '';
      const map: Record<string, string> = {
        installation: 'getting-started/installation.html',
        'quick-start': 'getting-started/quick-start.html',
        services: 'services/',
        updates: 'guides/update-manager.html',
      };
      const url = buildDocsUrl(map[page] || page);
      const opened = process.stdout.isTTY && !flags['no-browser'] ? openUrlInBrowser(url) : false;
      printOutput({ url, opened }, opened ? `Opened ${url}` : `Documentation URL: ${url}`, flags);
      return;
    }
    if (sub === 'search') {
      const query = rest.join(' ');
      const matches = searchCommandDefs(query);
      printOutput(
        { query, matches },
        matches.length === 0
          ? `No local commands matched "${query}". Online search: ${buildDocsUrl()}`
          : matches.slice(0, 15).map((m) => `- connect ${m.name}: ${m.description}\n  ${buildDocsUrl(m.docsPath)}`).join('\n'),
        flags,
      );
      return;
    }
    if (sub === 'command') {
      const name = rest.join(' ');
      printHelp(name);
      return;
    }
    if (sub === 'version') {
      const cfg = getDocsConfig();
      printOutput({ appVersion: APP_VERSION, docsUrl: cfg.siteUrl }, `Installed version: ${APP_VERSION}\nDocumentation URL: ${cfg.siteUrl}`, flags);
      return;
    }
    if (sub === 'offline') {
      const s = getOfflineDocsStatus();
      printOutput(s, `Offline docs (${s.version}): ${s.installed ? `installed at ${s.directory}` : 'not installed'}\nRemote docs: ${s.remoteUrl}`, flags);
      return;
    }
    if (sub === 'status') {
      const s = getDocsStatus();
      printOutput(
        s,
        [
          `Docs Source:   ${s.sourceDirectory}`,
          `Engine:        ${s.engine}`,
          `App Version:   ${s.appVersion}`,
          `Markdown:      ${s.markdownPages} page(s)`,
          `Built HTML:    ${s.htmlPages} page(s) (${s.buildStatus})`,
          `Screenshots:   ${s.screenshots} file(s)`,
          `GitHub Pages:  ${s.siteUrl} (base: ${s.base})`,
          `Validation:    ${s.validation ? (s.validation.ok ? 'PASS' : `FAIL (${s.validation.issues.length} issue(s))`) : 'N/A'}`,
        ].join('\n'),
        flags,
      );
      return;
    }
    if (sub === 'generate' || sub === 'sync') {
      const res = generateDocumentationArtifacts(process.cwd(), {
        commands: Boolean(flags.commands),
        configuration: Boolean(flags.configuration),
        api: Boolean(flags.api),
        releases: Boolean(flags.releases),
        all: Boolean(flags.all) || sub === 'sync',
      });
      const val = sub === 'sync' ? validateDocumentation() : null;
      printOutput({ ...res, validation: val }, `Generated ${res.generatedFiles.length} documentation artifact(s):\n${res.generatedFiles.map((f) => `  - ${f}`).join('\n')}`, flags);
      return;
    }
    if (sub === 'validate') {
      const report = validateDocumentation();
      printOutput(
        report,
        report.ok
          ? `[PASS] Validated ${report.markdownFilesChecked} Markdown file(s) with 0 errors.`
          : `[FAIL] ${report.issues.length} issue(s):\n${report.issues.slice(0, 25).map((i) => `  - [${i.rule}] ${i.file}: ${i.message}`).join('\n')}`,
        flags,
      );
      if (!report.ok) process.exitCode = 3;
      return;
    }
    if (sub === 'build') {
      const r = buildDocsSite(process.cwd(), { clean: Boolean(flags.clean), strict: Boolean(flags.strict) });
      printOutput(r, r.message, flags);
      if (!r.ok) process.exitCode = 1;
      return;
    }
    if (sub === 'clean') {
      const r = cleanDocsArtifacts();
      printOutput(r, `Cleaned: ${r.removed.join(', ') || '(nothing to remove)'}`, flags);
      return;
    }
    if (sub === 'serve') {
      serveDocsDev(process.cwd(), typeof flags.port === 'string' ? Number(flags.port) : 4173);
      return;
    }
    if (sub === 'preview') {
      previewDocsStatic(process.cwd(), typeof flags.port === 'string' ? Number(flags.port) : 4174);
      return;
    }
    if (sub === 'export') {
      const r = exportDocsArchive(process.cwd(), typeof flags.output === 'string' ? flags.output : undefined);
      printOutput(r, `Exported documentation archive: ${r.archivePath}\nSHA-256: ${r.sha256}`, flags);
      return;
    }
    if (sub === 'screenshots') {
      const r = runScreenshotPipeline(process.cwd(), {
        feature: typeof flags.feature === 'string' ? flags.feature : undefined,
        theme: flags.theme === 'dark' || flags.theme === 'light' ? flags.theme : 'all',
        check: Boolean(flags.check),
      });
      printOutput(r, r.message, flags);
      if (!r.ok) process.exitCode = 1;
      return;
    }
    if (sub === 'deployment') {
      const r = getDocsDeploymentStatus();
      printOutput(r, r.ok ? `Found ${r.runs.length} workflow run(s) for ${r.siteUrl}` : r.message || 'Unavailable', flags);
      return;
    }
    if (sub === 'deploy') {
      const cfg = getDocsConfig();
      const message = flags.setup
        ? `GitHub Pages setup uses .github/workflows/docs.yml (Actions source, base: ${cfg.base}, intended URL: ${cfg.siteUrl}). Enable Settings → Pages → Source: GitHub Actions in ${'hostqubix/connect'}.`
        : `Production GitHub Pages deployment is orchestrated through .github/workflows/docs.yml on authorized pushes/releases. Run \`connect docs deployment\` to inspect status.`;
      printOutput({ ok: true, siteUrl: cfg.siteUrl, workflow: '.github/workflows/docs.yml', dryRun: Boolean(flags['dry-run']) }, message, flags);
      return;
    }
    if (sub === 'doctor') {
      const checks = runDocsDoctor();
      printOutput({ checks }, checks.map((c) => `${statusTag(c.status)} ${c.check.padEnd(22)} ${c.message}`).join('\n'), flags);
      if (checks.some((c) => c.status === 'ERROR')) process.exitCode = 3;
      return;
    }
    if (sub === 'init') {
      fs.mkdirSync(path.join(process.cwd(), 'docs', '.vitepress', 'generated'), { recursive: true });
      const res = generateDocumentationArtifacts(process.cwd(), { all: true });
      printOutput(res, `Initialized documentation generated metadata (${res.generatedFiles.length} file(s)).`, flags);
      return;
    }
  }

  // Toolkit commands (projects, tunnel, cloudflare, dns, ports, domains, certificates, gateway, traffic, api, webhooks, monitor, docker, database, backup, diagnostics)
  const handled = await handleToolkitCommand(cmd, sub, rest, flags);
  if (handled) return;

  process.stderr.write(`Unknown command: connect ${positionals.join(' ')}\nRun \`connect --help\` for available commands.\n`);
  process.exitCode = EXIT_CODES[2].code;
}

main().catch((err) => {
  process.stderr.write(`[connect] Error: ${(err as Error).message}\n`);
  process.exitCode = 1;
});
