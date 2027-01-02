import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';
import { APP_NAME, APP_VERSION, DEFAULT_GATEWAY_PORT, DEFAULT_HOST, DEFAULT_MAIL_PORT, DEFAULT_WEB_PORT } from '@/config/constants';
import {
  checkNodeCompatibility,
  getInstalledPackageRoot,
  resolveInstalledCliEntrypoint,
  resolvePackageMetadata,
} from '@/config/version';
import { checkDatabaseIntegrity } from '@/server/database/client';
import { ensureDatabaseReady, findMigrationsFolder } from '@/server/database/migrate';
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
import {
  ALL_CLEAR_CATEGORY_IDS,
  executeClearCategories,
  getClearCategoriesOverview,
  type ClearCategoryId,
} from '@/server/storage/clear';
import { performFactoryReset } from '@/server/system/reset';
import { buildUninstallPlan, executeUninstall } from '@/server/uninstall/manager';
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
import { createTheme } from './ui';

async function checkWebHealth(host: string, port: number, timeoutMs = 1500): Promise<{ ok: boolean; status: number | null; version: string | null; error?: string }> {
  try {
    const res = await fetch(`http://${host}:${port}/api/health`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      return { ok: false, status: res.status, version: null, error: `HTTP ${res.status}` };
    }
    const body = (await res.json()) as { ok?: boolean; status?: string; version?: string; data?: { status?: string; version?: string } };
    const status = body.data?.status ?? body.status ?? null;
    const version = body.data?.version ?? body.version ?? null;
    return { ok: status === 'ok', status: res.status, version };
  } catch (err) {
    return { ok: false, status: null, version: null, error: (err as Error).message };
  }
}

function formatUptime(startedAt: string | null | undefined): string {
  if (!startedAt) return 'n/a';
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(startedAt).getTime()) / 1000));
  const h = Math.floor(diffSec / 3600);
  const m = Math.floor((diffSec % 3600) / 60);
  const s = diffSec % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

function runIdempotentInit(): {
  packageRoot: string;
  version: string;
  migrationsFolder: string;
  paths: ReturnType<typeof ensureAppDirectories>;
  keyId: string;
  keySource: string;
  dbIntegrity: string;
  queueTotal: number;
} {
  const pkg = resolvePackageMetadata();
  const migrationsFolder = findMigrationsFolder();
  const paths = ensureAppDirectories();
  const key = loadOrInitializeMasterKey(paths.root);
  const { sqlite } = ensureDatabaseReady();
  const integrity = checkDatabaseIntegrity(sqlite);
  if (!integrity.ok) {
    throw new Error(`SQLite integrity check failed: ${integrity.result}`);
  }
  const queueStats = getQueueStats();
  return {
    packageRoot: pkg.packageRoot,
    version: pkg.version,
    migrationsFolder,
    paths,
    keyId: key.keyId,
    keySource: key.source,
    dbIntegrity: integrity.result,
    queueTotal: queueStats.total,
  };
}

async function runInteractiveMenu(): Promise<void> {
  const t = createTheme();
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const cliEntry = resolveInstalledCliEntrypoint();
  const items: Array<{ label: string; args?: string[]; exit?: boolean }> = [
    { label: 'Open dashboard', args: ['open'] },
    { label: 'Start Connect', args: ['start', '--no-browser'] },
    { label: 'Stop Connect', args: ['stop'] },
    { label: 'Restart Connect', args: ['restart'] },
    { label: 'Runtime status', args: ['status'] },
    { label: 'Run diagnostics (doctor)', args: ['doctor'] },
    { label: 'Database status', args: ['database', 'status'] },
    { label: 'Background queue status', args: ['queue', 'status'] },
    { label: 'List backups', args: ['backup', 'list'] },
    { label: 'Check for updates', args: ['update', '--check'] },
    { label: 'Native service status', args: ['service', 'status'] },
    { label: 'Documentation URL', args: ['docs'] },
    { label: 'Preview uninstall plan', args: ['uninstall', '--dry-run'] },
    { label: 'Exit', exit: true },
  ];

  try {
    while (true) {
      const runtime = isRuntimeRunning();
      process.stdout.write(`\n${t.banner(APP_VERSION)}\n`);
      process.stdout.write(`${t.kv('Runtime', runtime.running ? t.green('Running') : t.dim('Stopped'), 10)}\n`);
      process.stdout.write(`${t.kv('Docs', buildDocsUrl(), 10)}\n\n`);
      items.forEach((item, idx) => {
        process.stdout.write(`  ${String(idx + 1).padStart(2)}) ${item.label}\n`);
      });
      let answer: string;
      try {
        answer = (await rl.question('\nSelect an option [1-14, q to quit]: ')).trim().toLowerCase();
      } catch {
        break;
      }
      if (answer === 'q' || answer === 'quit' || answer === 'exit') break;
      const choice = Number(answer);
      const selected = Number.isInteger(choice) && choice >= 1 && choice <= items.length ? items[choice - 1] : undefined;
      if (!selected) {
        process.stdout.write('Invalid selection.\n');
        continue;
      }
      if (selected.exit) break;
      if (selected.args) {
        process.stdout.write('\n');
        spawnSync(process.execPath, [cliEntry, ...selected.args], { stdio: 'inherit' });
      }
    }
  } finally {
    rl.close();
  }
}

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
      const subcommands = CLI_COMMANDS.filter((c) => c.name.startsWith(`${topic} `));
      if (subcommands.length > 0) {
        process.stdout.write(
          [
            `connect ${topic} — ${subcommands.length} subcommand(s)`,
            '',
            'Usage:',
            `  connect ${topic} <subcommand> [options]`,
            '',
            'Subcommands:',
            ...subcommands.map((c) => `  ${c.name.padEnd(24)} ${c.description}`),
            '',
            `Run \`connect help ${topic} <subcommand>\` for detailed usage.`,
            `Documentation: ${buildDocsUrl(subcommands[0]!.docsPath.split('#')[0])}`,
            '',
          ].join('\n'),
        );
        return;
      }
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

  if (cmd === 'menu' || cmd === 'manage' || (!cmd && !flags.help && !flags.json && process.stdin.isTTY && process.stdout.isTTY)) {
    await runInteractiveMenu();
    return;
  }

  if (!cmd || cmd === 'help' || (flags.help && cmd !== 'docs')) {
    printHelp(cmd === 'help' ? positionals.slice(1).join(' ') : cmd && cmd !== 'help' ? `${cmd}${sub ? ` ${sub}` : ''}` : undefined);
    return;
  }

  const nodeCompat = checkNodeCompatibility();
  if (!nodeCompat.ok && cmd !== 'doctor') {
    printOutput(
      { ok: false, error: nodeCompat.message, nodeVersion: nodeCompat.version, minMajor: nodeCompat.minMajor },
      `Error: ${nodeCompat.message}`,
      flags,
    );
    process.exitCode = 1;
    return;
  }

  const scope: ServiceScope = flags.system ? 'system' : 'user';
  const theme = createTheme(flags);

  // INIT
  if (cmd === 'init') {
    const init = runIdempotentInit();
    const text = [
      theme.banner(init.version),
      theme.section('System Environment'),
      theme.kv('Platform', `${os.platform()} ${os.arch()}`),
      theme.kv('Node.js', process.version),
      theme.kv('Package root', init.packageRoot),
      theme.kv('Database', 'SQLite (WAL)'),
      theme.kv('Data directory', init.paths.root),
      theme.section('Initializing Connect'),
      `  ${theme.okIcon()} Installation integrity`,
      `  ${theme.okIcon()} Migrations folder (${path.basename(init.migrationsFolder)})`,
      `  ${theme.okIcon()} Application directories`,
      `  ${theme.okIcon()} Encryption key (${init.keyId}, ${init.keySource})`,
      `  ${theme.okIcon()} SQLite database & integrity (${init.dbIntegrity})`,
      `  ${theme.okIcon()} Background queue (${init.queueTotal} job(s))`,
      '',
      `${theme.green('Initialization complete.')} Run \`connect start\` to launch.`,
    ].join('\n');
    printOutput(
      {
        initialized: true,
        version: init.version,
        packageRoot: init.packageRoot,
        migrationsFolder: init.migrationsFolder,
        dataDir: init.paths.root,
        databaseFile: init.paths.databaseFile,
        keyId: init.keyId,
        keySource: init.keySource,
        databaseIntegrity: init.dbIntegrity,
        queueJobs: init.queueTotal,
      },
      text,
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

    // Run idempotent initialization BEFORE launching supervisor so missing
    // migrations, directories, keys, or corrupt DB fail immediately and clearly.
    let init: ReturnType<typeof runIdempotentInit>;
    try {
      init = runIdempotentInit();
    } catch (err) {
      const msg = `Initialization failed: ${(err as Error).message}`;
      printOutput({ started: false, ready: false, state: 'FAILED', error: msg }, `${theme.errIcon()} ${msg}`, flags);
      process.exitCode = 1;
      return;
    }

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
      const actualHost = running.meta?.host ?? host;
      const actualWebPort = running.meta?.webPort ?? webPort;
      const url = `http://${actualHost}:${actualWebPort}`;
      const webHealth = await checkWebHealth(actualHost, actualWebPort, 1500);
      printOutput(
        { running: true, ready: webHealth.ok, alreadyRunning: true, url, pid: running.meta?.supervisorPid, health: webHealth },
        `Connect is already running at ${url} (PID ${running.meta?.supervisorPid}, health=${webHealth.ok ? 'READY' : 'DEGRADED'}).`,
        flags,
      );
      return;
    }

    const webBusy = await isPortListening(host, webPort);
    if (webBusy) {
      const msg = `Port ${webPort} is already in use. Specify --port <port> or stop the conflicting process.`;
      printOutput({ started: false, ready: false, state: 'FAILED', error: msg }, `${theme.errIcon()} ${msg}`, flags);
      process.exitCode = 1;
      return;
    }

    const paths = init.paths;
    const cliEntry = resolveInstalledCliEntrypoint(init.packageRoot);
    const logFd = fs.openSync(path.join(paths.logsDir, 'supervisor-bootstrap.log'), 'a', 0o600);
    const child = spawn(process.execPath, [cliEntry, 'runtime', 'run', '--port', String(webPort)], {
      cwd: init.packageRoot,
      detached: true,
      shell: false,
      stdio: ['ignore', logFd, logFd],
      env: { ...process.env, CONNECT_HOME: paths.root, HOSTQUBIX_WEB_PORT: String(webPort) },
    });
    fs.closeSync(logFd);
    child.unref();

    const url = `http://${host}:${webPort}`;
    const gatewayUrl = `http://${host}:${gatewayPort}`;
    const deadlineMs = typeof flags.timeout === 'string' ? Number(flags.timeout) : 20_000;
    const deadline = Date.now() + deadlineMs;
    let webHealth: Awaited<ReturnType<typeof checkWebHealth>> = { ok: false, status: null, version: null };
    let gatewayReady = false;

    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 350));
      [webHealth, gatewayReady] = await Promise.all([
        checkWebHealth(host, webPort, 1500),
        isPortListening(host, gatewayPort, 600),
      ]);
      if (webHealth.ok && gatewayReady) break;
    }

    const dbOk = init.dbIntegrity === 'ok';
    const ready = webHealth.ok && gatewayReady && dbOk;
    const state = ready ? 'READY' : webHealth.ok || gatewayReady ? 'DEGRADED' : 'FAILED';
    const text = [
      `HostQubix Connect ${init.version} — ${state === 'READY' ? theme.green('READY') : state === 'DEGRADED' ? theme.yellow('DEGRADED') : theme.red('FAILED')}`,
      theme.kv('Supervisor', `PID ${child.pid ?? 'unknown'}`, 14),
      theme.kv('Dashboard', `${url} (${webHealth.ok ? 'HTTP 200 ok' : webHealth.error || 'unhealthy'})`, 14),
      theme.kv('Gateway', `${gatewayUrl} (${gatewayReady ? 'listening' : 'not listening'})`, 14),
      theme.kv('Database', `${init.dbIntegrity} (SQLite)`, 14),
      theme.kv('Queue', `operational (${init.queueTotal} job(s))`, 14),
      theme.kv('Data dir', paths.root, 14),
      ...(!ready
        ? ['', `${theme.warnIcon()} Check logs: \`connect logs --component web\` and \`connect doctor\`.`]
        : []),
    ].join('\n');

    printOutput(
      {
        started: true,
        ready,
        state,
        pid: child.pid,
        version: init.version,
        url,
        gatewayUrl,
        checks: {
          web: webHealth,
          gateway: { listening: gatewayReady },
          database: { integrity: init.dbIntegrity, ok: dbOk },
          queue: { operational: true, total: init.queueTotal },
        },
      },
      text,
      flags,
    );
    if (!ready) {
      process.exitCode = 1;
      return;
    }
    if (!flags['no-browser'] && process.stdout.isTTY) {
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
    const init = runIdempotentInit();
    const paths = init.paths;
    const host = process.env.HOSTQUBIX_HOST || DEFAULT_HOST;
    const webPort = typeof flags.port === 'string' ? Number(flags.port) : Number(process.env.HOSTQUBIX_WEB_PORT || DEFAULT_WEB_PORT);
    const gatewayPort = Number(process.env.HOSTQUBIX_GATEWAY_PORT || DEFAULT_GATEWAY_PORT);
    const cliEntry = resolveInstalledCliEntrypoint(init.packageRoot);
    const child = spawn(process.execPath, [cliEntry, 'runtime', 'run', '--port', String(webPort)], {
      cwd: init.packageRoot,
      detached: true,
      stdio: 'ignore',
      shell: false,
      env: { ...process.env, CONNECT_HOME: paths.root, HOSTQUBIX_WEB_PORT: String(webPort) },
    });
    child.unref();

    const deadline = Date.now() + 20_000;
    let webHealth: Awaited<ReturnType<typeof checkWebHealth>> = { ok: false, status: null, version: null };
    let gatewayReady = false;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 350));
      [webHealth, gatewayReady] = await Promise.all([
        checkWebHealth(host, webPort, 1500),
        isPortListening(host, gatewayPort, 600),
      ]);
      if (webHealth.ok && gatewayReady) break;
    }
    const ready = webHealth.ok && gatewayReady;
    printOutput(
      { restarted: true, ready, pid: child.pid, web: webHealth, gatewayListening: gatewayReady },
      `Restarted Connect supervisor (PID ${child.pid}) — ${ready ? 'READY' : 'DEGRADED'}.`,
      flags,
    );
    if (!ready) process.exitCode = 1;
    return;
  }

  // STATUS
  if (cmd === 'status') {
    const paths = getAppPaths();
    const runtime = isRuntimeRunning(paths.root);
    const svc = getServiceStatus('user');
    const host = runtime.meta?.host ?? DEFAULT_HOST;
    const webPort = runtime.meta?.webPort ?? DEFAULT_WEB_PORT;
    const gatewayPort = runtime.meta?.gatewayPort ?? DEFAULT_GATEWAY_PORT;
    const mailPort = runtime.meta?.mailPort ?? DEFAULT_MAIL_PORT;
    let queueStats: ReturnType<typeof getQueueStats> | null = null;
    let dbHealth = 'uninitialized';
    try {
      if (fs.existsSync(paths.databaseFile)) {
        const { sqlite } = ensureDatabaseReady();
        dbHealth = checkDatabaseIntegrity(sqlite).result;
        queueStats = getQueueStats();
      }
    } catch {
      dbHealth = 'error';
    }

    const [webHealth, gatewayListening, mailListening] = runtime.running
      ? await Promise.all([
          checkWebHealth(host, webPort, 1200),
          isPortListening(host, gatewayPort, 500),
          isPortListening(host, mailPort, 500),
        ])
      : [{ ok: false, status: null, version: null }, false, false];

    const dbHealthy = dbHealth === 'ok';
    const queueHealthy = queueStats !== null;
    const health = !runtime.running
      ? 'STOPPED'
      : webHealth.ok && gatewayListening && dbHealthy && queueHealthy
        ? 'HEALTHY'
        : 'DEGRADED';

    const payload = {
      installedVersion: APP_VERSION,
      runningVersion: runtime.meta?.version ?? null,
      runtimeState: runtime.running ? (health === 'HEALTHY' ? 'READY' : 'DEGRADED') : 'STOPPED',
      health,
      uptime: runtime.running ? formatUptime(runtime.meta?.startedAt) : null,
      supervisorPid: runtime.running ? runtime.meta?.supervisorPid ?? null : null,
      dashboardUrl: `http://${host}:${webPort}`,
      gatewayUrl: `http://${host}:${gatewayPort}`,
      mailSmtp: `${host}:${mailPort}`,
      service: { kind: svc.kind, installed: svc.installed, enabled: svc.enabled, running: svc.running },
      autostart: svc.enabled,
      components: runtime.meta?.components ?? null,
      checks: {
        web: webHealth,
        gatewayListening,
        mailListening,
        databaseHealth: dbHealth,
        queueOperational: queueHealthy,
      },
      queue: queueStats,
      databaseHealth: dbHealth,
      dataDir: paths.root,
      logDir: paths.logsDir,
      memoryMb: Number((process.memoryUsage().rss / (1024 * 1024)).toFixed(1)),
      nodeVersion: process.version,
    };

    const componentRows = [
      ['Web', runtime.running ? (webHealth.ok ? 'Healthy' : 'Unhealthy') : 'Stopped', `${host}:${webPort}`],
      ['Worker', runtime.running ? (runtime.meta?.components?.worker?.status ?? 'running') : 'Stopped', 'Background'],
      ['Gateway', runtime.running ? (gatewayListening ? 'Listening' : 'Down') : 'Stopped', `${host}:${gatewayPort}`],
      ['Mail SMTP', runtime.running ? (mailListening ? 'Listening' : (runtime.meta?.components?.mail?.status ?? 'Stopped')) : 'Stopped', `${host}:${mailPort}`],
      ['Database', dbHealthy ? 'Healthy' : dbHealth, 'SQLite'],
      ['Queue', queueStats ? (queueStats.paused ? 'Paused' : 'Operational') : 'Unavailable', queueStats ? `${queueStats.counts.pending} pending / ${queueStats.counts.failed} failed` : 'n/a'],
    ];

    const text = [
      `${theme.bold(`HostQubix Connect ${APP_VERSION}`)}`,
      '',
      theme.kv('Runtime', `${theme.statusDot(runtime.running)} ${payload.runtimeState}`),
      theme.kv('Health', `${theme.statusDot(health === 'HEALTHY')} ${health}`),
      ...(payload.uptime ? [theme.kv('Uptime', payload.uptime)] : []),
      ...(payload.supervisorPid ? [theme.kv('Supervisor', `PID ${payload.supervisorPid}`)] : []),
      theme.section('Components'),
      theme.table(['Component', 'Status', 'Address / Info'], componentRows),
      theme.section('Environment'),
      theme.kv('Service', `${svc.kind} (${svc.installed ? `installed, running=${svc.running}` : 'not installed'})`),
      theme.kv('Autostart', svc.enabled ? 'Enabled' : 'Disabled'),
      theme.kv('Memory (CLI)', `${payload.memoryMb} MiB`),
      theme.kv('Dashboard', payload.dashboardUrl),
      theme.kv('Data directory', paths.root),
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
    let pkgCheck: { check: string; status: 'PASS' | 'ERROR'; message: string };
    try {
      const meta = resolvePackageMetadata();
      const mig = findMigrationsFolder();
      pkgCheck = { check: 'package-assets', status: 'PASS', message: `${meta.name}@${meta.version} (migrations: ${mig})` };
    } catch (err) {
      pkgCheck = { check: 'package-assets', status: 'ERROR', message: (err as Error).message };
    }
    const checks = [
      { check: 'node', status: Number(process.versions.node.split('.')[0]) >= 24 ? 'PASS' : 'ERROR', message: `Node.js ${process.version} (${caps.osName}/${caps.arch})` },
      pkgCheck,
      { check: 'data-dir', status: fs.existsSync(paths.root) ? 'PASS' : 'WARNING', message: paths.root },
      { check: 'master-key', status: key.initialized ? 'PASS' : 'WARNING', message: key.initialized ? `${key.keyId} (${key.source})` : 'Not initialized yet (run `connect init`)' },
      ...svcChecks,
      ...results.map((r) => ({ check: r.checkType, status: r.status === 'pass' ? 'PASS' : r.status === 'warn' ? 'WARNING' : 'ERROR', message: `${r.summary} (${r.durationMs}ms)` })),
    ];
    const passed = checks.filter((c) => c.status === 'PASS').length;
    const warnings = checks.filter((c) => c.status === 'WARNING').length;
    const failed = checks.filter((c) => c.status === 'ERROR').length;
    const text = [
      `${theme.bold(`HostQubix Connect Doctor (v${APP_VERSION})`)}`,
      '',
      ...checks.map((c) => {
        const icon = c.status === 'PASS' ? theme.okIcon() : c.status === 'WARNING' ? theme.warnIcon() : theme.errIcon();
        return `  ${icon} ${c.check.padEnd(18)} ${c.message}`;
      }),
      theme.section('Diagnostics complete'),
      theme.kv('Passed', String(passed), 10),
      theme.kv('Warnings', String(warnings), 10),
      theme.kv('Failed', String(failed), 10),
    ].join('\n');
    printOutput(
      { platform: caps, checks, summary: { passed, warnings, failed } },
      text,
      flags,
    );
    if (failed > 0) process.exitCode = 3;
    return;
  }

  // REPAIR
  if (cmd === 'repair') {
    const init = runIdempotentInit();
    const svc = getServiceStatus('user');
    const svcRepair = svc.installed ? repairService('user') : null;
    const payload = {
      repaired: true,
      version: init.version,
      databaseIntegrity: init.dbIntegrity,
      migrationsFolder: init.migrationsFolder,
      serviceRepair: svcRepair,
    };
    const text = [
      `${theme.okIcon()} Repaired directories, encryption key, database migrations (${init.dbIntegrity}), and queue.`,
      ...(svcRepair ? [`${svcRepair.ok ? theme.okIcon() : theme.warnIcon()} Service repair: ${svcRepair.message}`] : ['  No native user service installed to repair.']),
    ].join('\n');
    printOutput(payload, text, flags);
    if (svcRepair && !svcRepair.ok) process.exitCode = 1;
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
    const isPlain = Boolean(flags.plain) || Boolean(flags.json) || Boolean(flags['no-follow']);
    const canTui =
      !isPlain &&
      process.env.CI !== 'true' &&
      process.env.CI !== '1' &&
      process.env.TERM !== 'dumb' &&
      Boolean(process.stdin.isTTY && process.stdout.isTTY);

    const screenMap: Record<string, string> = {
      overview: 'overview',
      web: 'web',
      worker: 'worker',
      gateway: 'gateway',
      mail: 'mail',
      smtp: 'mail',
      cloudflare: 'cloudflare',
      database: 'database',
      system: 'system',
      errors: 'errors',
      diagnostics: 'diagnostics',
    };
    const requestedScreen = flags.errors
      ? 'errors'
      : sub && screenMap[sub.toLowerCase()]
        ? screenMap[sub.toLowerCase()]
        : typeof flags.component === 'string' && screenMap[flags.component.toLowerCase()]
          ? screenMap[flags.component.toLowerCase()]
          : 'overview';

    if (canTui || flags['tui-dev']) {
      const tuiBundlePath = path.resolve(__dirname, 'tui.mjs');
      if (fs.existsSync(tuiBundlePath)) {
        const { pathToFileURL } = await import('node:url');
        // Use dynamic import() so CJS CLI cleanly loads ESM Ink 7 bundle
        const tuiUrl = pathToFileURL(tuiBundlePath).href;
        const loadEsm = new Function('u', 'return import(u)') as (u: string) => Promise<{
          launchConnectTui: (opts: { mode: 'dev' | 'attach'; initialScreen?: string; customDataDir?: string }) => Promise<void>;
        }>;
        const tuiMod = await loadEsm(tuiUrl);
        await tuiMod.launchConnectTui({
          mode: flags['tui-dev'] ? 'dev' : 'attach',
          initialScreen: requestedScreen,
          customDataDir: paths.root,
        });
        return;
      }
    }

    const component =
      (sub && screenMap[sub.toLowerCase()]) ||
      (typeof flags.component === 'string' ? flags.component : 'worker');
    const linesCount = Number(flags.tail ?? flags.lines ?? 100);
    const searchNeedle = typeof flags.search === 'string' ? flags.search.toLowerCase() : '';
    const levelNeedle = typeof flags.level === 'string' ? flags.level.toLowerCase() : '';
    const candidate = path.join(paths.logsDir, `${component}.log`);
    if (!fs.existsSync(candidate)) {
      const available = fs.existsSync(paths.logsDir) ? fs.readdirSync(paths.logsDir) : [];
      printOutput(
        { component, lines: [], available },
        `Log file not found: ${candidate}\nAvailable logs: ${available.join(', ') || '(none)'}`,
        flags,
      );
      return;
    }
    let content = fs.readFileSync(candidate, 'utf8').split(/\r?\n/).filter(Boolean);
    if (flags.errors) content = content.filter((l) => /error|fatal|warn/i.test(l));
    if (levelNeedle) content = content.filter((l) => l.toLowerCase().includes(levelNeedle));
    if (searchNeedle) content = content.filter((l) => l.toLowerCase().includes(searchNeedle));
    const tail = content.slice(-linesCount);
    printOutput({ component, file: candidate, lines: tail }, tail.join('\n'), flags);
    return;
  }

  // CONFIG
  if (cmd === 'config') {
    const paths = getAppPaths();
    const updateSettings = loadUpdateSettings(paths.root);
    const cfgObj = {
      paths: {
        root: paths.root,
        configDir: paths.configDir,
        databaseFile: paths.databaseFile,
        logsDir: paths.logsDir,
        backupsDir: paths.backupsDir,
      },
      ports: { web: DEFAULT_WEB_PORT, gateway: DEFAULT_GATEWAY_PORT, host: DEFAULT_HOST },
      updates: updateSettings,
    };
    if (sub === 'path') {
      printOutput({ configDir: paths.configDir, dataDir: paths.root }, paths.configDir, flags);
      return;
    }
    if (sub === 'validate') {
      const validPolicy = ['disabled', 'notify', 'automatic'].includes(updateSettings.policy);
      const validChannel = ['stable', 'beta', 'alpha', 'rc'].includes(updateSettings.channel);
      const ok = validPolicy && validChannel;
      printOutput(
        { ok, validPolicy, validChannel, config: cfgObj },
        ok ? `${theme.okIcon()} Configuration is valid.` : `${theme.errIcon()} Invalid update configuration.`,
        flags,
      );
      if (!ok) process.exitCode = 3;
      return;
    }
    if (sub === 'get') {
      const key = rest[0] || '';
      const map: Record<string, unknown> = {
        'paths.root': paths.root,
        'paths.configDir': paths.configDir,
        'paths.databaseFile': paths.databaseFile,
        'paths.logsDir': paths.logsDir,
        'ports.web': DEFAULT_WEB_PORT,
        'ports.gateway': DEFAULT_GATEWAY_PORT,
        'updates.policy': updateSettings.policy,
        'updates.channel': updateSettings.channel,
      };
      if (!(key in map)) {
        process.stderr.write(`Unknown config key "${key}".\n`);
        process.exitCode = 2;
        return;
      }
      printOutput({ key, value: map[key] }, String(map[key]), flags);
      return;
    }
    if (sub === 'set') {
      const key = rest[0] || '';
      const value = rest[1] || '';
      if (key === 'updates.policy' && ['disabled', 'notify', 'automatic'].includes(value)) {
        const next = { ...updateSettings, policy: value as 'disabled' | 'notify' | 'automatic' };
        saveUpdateSettings(next, paths.root);
        printOutput({ key, value }, `Set ${key} = ${value}`, flags);
        return;
      }
      if (key === 'updates.channel' && ['stable', 'beta', 'alpha', 'rc'].includes(value)) {
        const next = { ...updateSettings, channel: value as UpdateChannel };
        saveUpdateSettings(next, paths.root);
        printOutput({ key, value }, `Set ${key} = ${value}`, flags);
        return;
      }
      process.stderr.write(`Unsupported or invalid config key/value: ${key}=${value}\nAllowed: updates.policy (disabled|notify|automatic), updates.channel (stable|beta|alpha|rc)\n`);
      process.exitCode = 2;
      return;
    }
    if (sub === 'reset') {
      const defaults = { ...updateSettings, policy: 'notify' as const, channel: 'stable' as const };
      saveUpdateSettings(defaults, paths.root);
      printOutput({ reset: true, updates: defaults }, 'Reset update configuration to defaults (policy=notify, channel=stable).', flags);
      return;
    }
    printOutput(
      cfgObj,
      JSON.stringify(cfgObj, null, 2),
      flags,
    );
    return;
  }

  // CLEAR (logs & received data only — NEVER deletes credentials or config)
  if (cmd === 'clear') {
    const categories = getClearCategoriesOverview();
    const dryRun = Boolean(flags['dry-run']);
    const onlyRaw = typeof flags.only === 'string' ? flags.only : '';
    let chosen: ClearCategoryId[];

    if (onlyRaw.trim()) {
      chosen = onlyRaw
        .split(',')
        .map((s) => s.trim() as ClearCategoryId)
        .filter((id) => ALL_CLEAR_CATEGORY_IDS.includes(id));
      if (chosen.length === 0) {
        process.stderr.write(`No valid categories in --only. Valid: ${ALL_CLEAR_CATEGORY_IDS.join(', ')}\n`);
        process.exitCode = 2;
        return;
      }
    } else if (flags.all) {
      chosen = ALL_CLEAR_CATEGORY_IDS;
    } else if (dryRun) {
      chosen = categories.filter((c) => c.defaultSelected).map((c) => c.id);
    } else if (process.stdin.isTTY && process.stdout.isTTY && !flags.json) {
      const tuiBundlePath = path.resolve(__dirname, 'tui.mjs');
      if (!fs.existsSync(tuiBundlePath)) {
        process.stderr.write(
          'Interactive TUI bundle not found in this installation. Reinstall @hostqubix/connect (`npm install -g @hostqubix/connect`), run `npm run build:processes` from a source checkout, or pass --all / --only.\n',
        );
        process.exitCode = 1;
        return;
      }
      const { pathToFileURL } = await import('node:url');
      const loadEsm = new Function('u', 'return import(u)') as (u: string) => Promise<{
        launchClearMultiSelect: (cats: typeof categories) => Promise<ClearCategoryId[]>;
      }>;
      const tuiMod = await loadEsm(pathToFileURL(tuiBundlePath).href);
      chosen = await tuiMod.launchClearMultiSelect(categories);
      if (chosen.length === 0) {
        return;
      }
    } else {
      process.stderr.write('Non-interactive mode requires --all or --only <categories> (or --dry-run).\n');
      process.exitCode = 2;
      return;
    }

    if (!dryRun && !flags.yes && (onlyRaw.trim() || flags.all)) {
      const ok = await confirmAction(
        `Clear ${chosen.length} data category(ies) (${chosen.join(', ')})? Credentials & configs are preserved.`,
        false,
      );
      if (!ok) {
        process.stdout.write('Cancelled.\n');
        return;
      }
    }

    const res = executeClearCategories(chosen, { dryRun });
    const text = [
      `${dryRun ? 'Clear Dry Run' : theme.green('Cleared selected data')}:`,
      ...res.cleared.map((c) => `  ${theme.okIcon()} ${c.label.padEnd(30)} ${c.removedCount} item(s)${c.freedBytes > 0 ? ` (${(c.freedBytes / 1024).toFixed(1)} KiB)` : ''}`),
      '',
      res.preservedNote,
    ].join('\n');
    printOutput(res, text, flags);
    return;
  }

  // RESET
  if (cmd === 'reset') {
    const paths = getAppPaths();
    const scopeMode = flags.configuration ? 'configuration' : flags.database ? 'database' : 'all';
    const targetList =
      scopeMode === 'configuration'
        ? [path.join(paths.updatesDir, 'settings.json')]
        : scopeMode === 'database'
          ? [paths.databaseFile, `${paths.databaseFile}-wal`, `${paths.databaseFile}-shm`]
          : [paths.root];
    if (flags['dry-run']) {
      printOutput(
        { dryRun: true, scope: scopeMode, wouldReset: targetList },
        `Reset dry run (scope: ${scopeMode}):\n${targetList.map((p) => `  - ${p}`).join('\n')}\nProject source code is never deleted.`,
        flags,
      );
      return;
    }
    const ok = await confirmAction(
      `Reset local Connect ${scopeMode} data? (Your project source code is never deleted)`,
      Boolean(flags.yes),
    );
    if (!ok) {
      process.stdout.write('Cancelled.\n');
      return;
    }
    if (scopeMode === 'configuration') {
      const f = path.join(paths.updatesDir, 'settings.json');
      if (fs.existsSync(f)) fs.rmSync(f, { force: true });
      printOutput({ reset: true, scope: scopeMode }, 'Configuration settings reset to defaults.', flags);
      return;
    }
    if (scopeMode === 'database') {
      await stopRunningSupervisor({ timeoutMs: 10_000 });
      for (const f of targetList) {
        if (fs.existsSync(f)) fs.rmSync(f, { force: true });
      }
      printOutput({ reset: true, scope: scopeMode }, 'Local database cleared. Run `connect init` or `connect start` to recreate it.', flags);
      return;
    }
    await performFactoryReset({ stopProcesses: true });
    printOutput({ reset: true, scope: scopeMode }, 'Connect local data has been reset.', flags);
    return;
  }

  // UNINSTALL
  if (cmd === 'uninstall') {
    const purge = Boolean(flags['purge-data']) && !Boolean(flags['keep-data']);
    const dryRun = Boolean(flags['dry-run']);
    const plan = buildUninstallPlan({ purgeData: purge });
    const planText = [
      `${theme.bold(`Uninstall HostQubix Connect ${plan.installedVersion}`)}${dryRun ? ' (DRY RUN)' : ''}`,
      '',
      theme.kv('Package', `${plan.packageName} (${plan.isGlobalNpmInstall ? 'global npm' : 'local/source'})`),
      theme.kv('Install path', plan.installPath),
      theme.kv('Data dir', plan.dataDir),
      theme.kv('Runtime', plan.runtimeRunning ? 'Running (will stop)' : 'Stopped'),
      theme.section('Will remove'),
      ...plan.willRemove.map((item) => `  ${theme.errIcon()} ${item}`),
      theme.section('Will preserve'),
      ...plan.willPreserve.map((item) => `  ${theme.okIcon()} ${item}`),
      '',
    ].join('\n');

    if (dryRun) {
      printOutput({ dryRun: true, plan }, `${planText}Dry run complete. Nothing was removed.`, flags);
      return;
    }

    if (!flags.json) process.stdout.write(planText);
    const msg = purge
      ? `Stop Connect, remove services, ${plan.isGlobalNpmInstall ? 'uninstall global package, ' : ''}AND permanently purge ${plan.dataDir}?`
      : `Stop Connect, remove native services${plan.isGlobalNpmInstall ? ', and uninstall global package' : ''}? (User data will be preserved)`;
    const ok = await confirmAction(msg, Boolean(flags.yes));
    if (!ok) {
      process.stdout.write('Uninstall cancelled.\n');
      return;
    }

    const res = await executeUninstall({ purgeData: purge, dryRun: false });
    printOutput(res, res.message, flags);
    if (!res.ok) process.exitCode = 1;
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
    if (sub === 'workflows') {
      const wfDir = path.join(getInstalledPackageRoot(), '.github', 'workflows');
      const altDir = path.join(process.cwd(), '.github', 'workflows');
      const dir = fs.existsSync(wfDir) ? wfDir : fs.existsSync(altDir) ? altDir : null;
      const workflows = dir ? fs.readdirSync(dir).filter((f) => f.endsWith('.yml') || f.endsWith('.yaml')).sort() : [];
      printOutput({ directory: dir, workflows }, workflows.length ? workflows.map((w) => `- ${w}`).join('\n') : 'No workflow files found.', flags);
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
