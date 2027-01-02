import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

const mode = process.argv[2] === 'start' ? 'start' : 'dev';
const rawArgs = process.argv.slice(3);
const forcePlain = rawArgs.includes('--plain') || process.env.CI === 'true' || process.env.TERM === 'dumb';
const forceTui = rawArgs.includes('--tui');
const useTui = mode === 'dev' && !forcePlain && (forceTui || Boolean(process.stdin.isTTY && process.stdout.isTTY)) && fs.existsSync('dist/cli/tui.mjs');
const host = process.env.HOSTQUBIX_HOST || '127.0.0.1';
const webPort = Number(process.env.HOSTQUBIX_WEB_PORT || 3080);
const gatewayPort = Number(process.env.HOSTQUBIX_GATEWAY_PORT || 9080);
const mailPort = Number(process.env.CONNECT_MAIL_PORT || 1025);
const mailEnabled = process.env.CONNECT_MAIL_ENABLED !== 'false';
const docsPort = Number(process.env.CONNECT_DOCS_PORT || 4173);
const docsBase = process.env.CONNECT_DOCS_BASE || '/connect/';

function resolveDataDir() {
  if (process.env.CONNECT_DATA_DIR) return path.resolve(process.env.CONNECT_DATA_DIR);
  if (process.env.HOSTQUBIX_DATA_DIR) return path.resolve(process.env.HOSTQUBIX_DATA_DIR);

  let primary;
  let legacy;
  if (process.platform === 'win32') {
    const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    primary = path.join(local, 'Connect');
    legacy = path.join(local, 'HostQubix', 'Connect');
  } else if (process.platform === 'darwin') {
    primary = path.join(os.homedir(), 'Library', 'Application Support', 'Connect');
    legacy = path.join(os.homedir(), 'Library', 'Application Support', 'HostQubix', 'Connect');
  } else {
    const xdg = process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
    primary = path.join(xdg, 'connect');
    legacy = path.join(xdg, 'hostqubix-connect');
  }

  if (
    !fs.existsSync(path.join(primary, 'database', 'connect.sqlite')) &&
    fs.existsSync(path.join(legacy, 'database', 'connect.sqlite'))
  ) {
    return legacy;
  }
  return primary;
}

function isPortOpen(p) {
  return new Promise((resolve) => {
    const s = net.createConnection({ host, port: p });
    s.setTimeout(600);
    s.on('connect', () => {
      s.destroy();
      resolve(true);
    });
    s.on('error', () => {
      s.destroy();
      resolve(false);
    });
    s.on('timeout', () => {
      s.destroy();
      resolve(false);
    });
  });
}

function ensureDirs(root) {
  const subs = [
    'database',
    'bin',
    'credentials',
    'connectors',
    'configurations',
    'projects',
    'logs',
    'payloads',
    'backups',
    'downloads',
    'updates',
    'spool',
    'runtime',
    'runtime/pm2',
  ];
  for (const s of subs) {
    fs.mkdirSync(path.join(root, s), { recursive: true });
  }
}

function binPath(name) {
  const ext = process.platform === 'win32' ? '.cmd' : '';
  return path.resolve(process.cwd(), 'node_modules', '.bin', `${name}${ext}`);
}

async function main() {
  const dataDir = resolveDataDir();
  ensureDirs(dataDir);

  const sharedEnv = {
    ...process.env,
    CONNECT_DATA_DIR: dataDir,
    HOSTQUBIX_DATA_DIR: dataDir,
    HOSTQUBIX_HOST: host,
    HOSTQUBIX_WEB_PORT: String(webPort),
    HOSTQUBIX_GATEWAY_PORT: String(gatewayPort),
    CONNECT_MAIL_PORT: String(mailPort),
  };

  console.log(`[Connect] Starting in ${mode.toUpperCase()} mode (${process.platform}/${process.arch})`);
  console.log(`[Connect] Data directory: ${dataDir}`);

  // Automatic DB initialization & migration check before spawning processes
  const tsxBin = binPath('tsx');
  if (fs.existsSync(tsxBin) && fs.existsSync('scripts/migrate.ts')) {
    const mig = spawnSync(tsxBin, ['scripts/migrate.ts'], {
      env: sharedEnv,
      stdio: 'inherit',
    });
    if (mig.status !== 0) {
      console.error('[Connect] Automatic database migration failed.');
      process.exit(mig.status ?? 1);
    }
  }

  if (mode === 'start') {
    const needsBuild =
      !fs.existsSync('.next/BUILD_ID') ||
      !fs.existsSync('dist/processes/worker.js') ||
      !fs.existsSync('dist/processes/gateway.js') ||
      !fs.existsSync('dist/processes/mail.js') ||
      !fs.existsSync('dist/cli/tui.mjs');

    if (needsBuild) {
      console.log('[Connect] Production build not found; building automatically…');
      const nextBin = binPath('next');
      const b1 = spawnSync(nextBin, ['build', '--webpack'], { env: sharedEnv, stdio: 'inherit' });
      if (b1.status !== 0) {
        console.error('[Connect] Next.js production build failed.');
        process.exit(b1.status ?? 1);
      }
      const b2 = spawnSync(process.execPath, ['scripts/build-processes.mjs'], {
        env: sharedEnv,
        stdio: 'inherit',
      });
      if (b2.status !== 0) {
        console.error('[Connect] Process bundle build failed.');
        process.exit(b2.status ?? 1);
      }
    }

    const cliDist = path.resolve(process.cwd(), 'dist', 'cli', 'index.js');
    if (fs.existsSync(cliDist)) {
      const res = spawnSync(process.execPath, [cliDist, 'runtime', 'run', '--port', String(webPort)], {
        env: sharedEnv,
        stdio: 'inherit',
      });
      process.exit(res.status ?? 0);
    }
  }

  // Dev mode (or production fallback): spawn web + worker + gateway cleanly with single-instance guards
  const children = [];
  const componentPids = { web: null, worker: null, gateway: null, mail: null };
  const devSessionFile = path.join(dataDir, 'runtime', 'dev-session.json');
  const writeDevSession = () => {
    try {
      fs.writeFileSync(
        devSessionFile,
        JSON.stringify(
          {
            mode: 'dev',
            launcherPid: process.pid,
            startedAt: sessionStartedAt,
            host,
            webPort,
            gatewayPort,
            mailPort,
            mailEnabled,
            pids: componentPids,
          },
          null,
          2,
        ),
        { mode: 0o600 },
      );
    } catch {}
  };
  const sessionStartedAt = new Date().toISOString();
  const spawnManaged = (label, cmd, args, logFileName = null, componentKey = null) => {
    let stdio = 'inherit';
    let fd = null;
    if (useTui && logFileName) {
      const logPath = path.join(dataDir, 'logs', logFileName);
      fd = fs.openSync(logPath, 'a', 0o600);
      stdio = ['ignore', fd, fd];
    }
    const child = spawn(cmd, args, {
      env: sharedEnv,
      stdio,
      shell: false,
    });
    if (fd !== null) {
      try { fs.closeSync(fd); } catch {}
    }
    if (componentKey && child.pid) {
      componentPids[componentKey] = child.pid;
      writeDevSession();
    }
    child.on('exit', (code) => {
      if (componentKey) {
        componentPids[componentKey] = null;
        writeDevSession();
      }
      if (!useTui && code !== null && code !== 0) {
        console.error(`[${label}] exited with code ${code}`);
      }
    });
    children.push({ label, child });
  };

  const webInUse = await isPortOpen(webPort);
  if (webInUse) {
    console.error(`[Connect] Port ${webPort} is already in use. Stop the existing process or set HOSTQUBIX_WEB_PORT.`);
    process.exit(1);
  }

  // Prevent duplicate gateway instance
  const gwInUse = await isPortOpen(gatewayPort);
  if (!gwInUse) {
    if (mode === 'dev' && fs.existsSync(tsxBin)) {
      spawnManaged('connect-gateway', tsxBin, ['watch', 'processes/gateway.ts'], 'gateway.log', 'gateway');
    } else if (fs.existsSync('dist/processes/gateway.js')) {
      spawnManaged('connect-gateway', process.execPath, ['dist/processes/gateway.js'], 'gateway.log', 'gateway');
    }
  } else {
    console.log(`[Connect] Reusing running connect-gateway on ${host}:${gatewayPort}`);
  }

  // Prevent duplicate mail SMTP instance
  if (mailEnabled) {
    const mailInUse = await isPortOpen(mailPort);
    if (!mailInUse) {
      if (mode === 'dev' && fs.existsSync(tsxBin)) {
        spawnManaged('connect-mail', tsxBin, ['watch', 'processes/mail.ts'], 'mail.log', 'mail');
      } else if (fs.existsSync('dist/processes/mail.js')) {
        spawnManaged('connect-mail', process.execPath, ['dist/processes/mail.js'], 'mail.log', 'mail');
      }
    } else {
      console.log(`[Connect] Reusing running connect-mail on ${host}:${mailPort}`);
    }
  }

  // Prevent duplicate worker via simple PID lock file
  const workerLock = path.join(dataDir, 'runtime', 'worker.pid');
  let workerRunning = false;
  if (fs.existsSync(workerLock)) {
    const oldPid = Number(fs.readFileSync(workerLock, 'utf8').trim());
    if (oldPid > 0) {
      try {
        process.kill(oldPid, 0);
        workerRunning = true;
        componentPids.worker = oldPid;
      } catch {
        workerRunning = false;
      }
    }
  }
  if (!workerRunning) {
    if (mode === 'dev' && fs.existsSync(tsxBin)) {
      spawnManaged('connect-worker', tsxBin, ['watch', 'processes/worker.ts'], 'worker.log', 'worker');
    } else if (fs.existsSync('dist/processes/worker.js')) {
      spawnManaged('connect-worker', process.execPath, ['dist/processes/worker.js'], 'worker.log', 'worker');
    }
  } else {
    console.log('[Connect] Reusing running connect-worker');
  }

  const nextBin = binPath('next');
  if (mode === 'dev') {
    spawnManaged('connect-web', nextBin, ['dev', '-H', host, '-p', String(webPort)], 'web.log', 'web');
  } else {
    spawnManaged('connect-web', nextBin, ['start', '-H', host, '-p', String(webPort)], 'web.log', 'web');
  }
  writeDevSession();

  let docsUrl = null;
  if (mode === 'dev') {
    const vitepressBin = binPath('vitepress');
    const docsConfigExists = fs.existsSync('docs/.vitepress/config.mts');
    if (fs.existsSync(vitepressBin) && docsConfigExists) {
      const normalizedBase = docsBase.startsWith('/') ? docsBase : `/${docsBase}`;
      const baseWithSlash = normalizedBase.endsWith('/') ? normalizedBase : `${normalizedBase}/`;
      docsUrl = `http://${host}:${docsPort}${baseWithSlash}`;
      const docsInUse = await isPortOpen(docsPort);
      if (!docsInUse) {
        let docsStdio = 'inherit';
        let docsFd = null;
        if (useTui) {
          docsFd = fs.openSync(path.join(dataDir, 'logs', 'docs.log'), 'a', 0o600);
          docsStdio = ['ignore', docsFd, docsFd];
        }
        const docsChild = spawn(
          vitepressBin,
          ['dev', 'docs', '--host', host, '--port', String(docsPort)],
          {
            env: { ...sharedEnv, CONNECT_DOCS_BASE: baseWithSlash },
            stdio: docsStdio,
            shell: false,
          },
        );
        if (docsFd !== null) {
          try { fs.closeSync(docsFd); } catch {}
        }
        docsChild.on('exit', (code) => {
          if (!useTui && code !== null && code !== 0) {
            console.error(`[connect-docs] exited with code ${code}`);
          }
        });
        children.push({ label: 'connect-docs', child: docsChild });
      } else if (!useTui) {
        console.log(`[Connect] Reusing running connect-docs on ${host}:${docsPort}`);
      }
    }
  }

  if (!useTui) {
    console.log(`\n[Connect] Dashboard: http://${host}:${webPort}`);
    console.log(`[Connect] Gateway:   http://${host}:${gatewayPort}`);
    console.log(`[Connect] Mail SMTP: ${mailEnabled ? `${host}:${mailPort}` : 'disabled'}`);
    if (docsUrl) {
      console.log(`[Connect] Docs:      ${docsUrl}`);
    }
  }

  const shutdown = () => {
    if (!useTui) console.log('\n[Connect] Shutting down all managed processes…');
    try { fs.rmSync(devSessionFile, { force: true }); } catch {}
    for (const { child } of children) {
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
    }
    setTimeout(() => process.exit(0), 500);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  if (useTui && fs.existsSync('dist/cli/index.js')) {
    const cli = spawn(process.execPath, ['dist/cli/index.js', 'logs', '--tui-dev'], {
      env: sharedEnv,
      stdio: 'inherit',
      shell: false,
    });
    cli.on('exit', () => shutdown());
  }
}

main().catch((err) => {
  console.error('[Connect] Launcher error:', err);
  process.exit(1);
});
