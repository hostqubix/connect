import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

const mode = process.argv[2] === 'start' ? 'start' : 'dev';
const host = process.env.HOSTQUBIX_HOST || '127.0.0.1';
const webPort = Number(process.env.HOSTQUBIX_WEB_PORT || 3080);
const gatewayPort = Number(process.env.HOSTQUBIX_GATEWAY_PORT || 9080);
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
      !fs.existsSync('dist/processes/gateway.js');

    if (needsBuild) {
      console.log('[Connect] Production build not found; building automatically…');
      const nextBin = binPath('next');
      const b1 = spawnSync(nextBin, ['build'], { env: sharedEnv, stdio: 'inherit' });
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

    const pm2Bin = binPath('pm2');
    if (fs.existsSync(pm2Bin)) {
      const pm2Env = { ...sharedEnv, PM2_HOME: path.join(dataDir, 'runtime', 'pm2') };
      const res = spawnSync(pm2Bin, ['start', 'ecosystem.config.cjs'], {
        env: pm2Env,
        stdio: 'inherit',
      });
      if (res.status === 0) {
        console.log(`\n[Connect] Ready at http://${host}:${webPort} (gateway: http://${host}:${gatewayPort})`);
        console.log('[Connect] Processes supervised via isolated PM2: connect-web, connect-worker, connect-gateway');
        return;
      }
      console.warn('[Connect] PM2 startup unavailable; falling back to direct supervised child processes.');
    }
  }

  // Dev mode (or production fallback): spawn web + worker + gateway cleanly with single-instance guards
  const children = [];
  const spawnManaged = (label, cmd, args) => {
    const child = spawn(cmd, args, {
      env: sharedEnv,
      stdio: 'inherit',
      shell: false,
    });
    child.on('exit', (code) => {
      if (code !== null && code !== 0) {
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
      spawnManaged('connect-gateway', tsxBin, ['watch', 'processes/gateway.ts']);
    } else if (fs.existsSync('dist/processes/gateway.js')) {
      spawnManaged('connect-gateway', process.execPath, ['dist/processes/gateway.js']);
    }
  } else {
    console.log(`[Connect] Reusing running connect-gateway on ${host}:${gatewayPort}`);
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
      } catch {
        workerRunning = false;
      }
    }
  }
  if (!workerRunning) {
    if (mode === 'dev' && fs.existsSync(tsxBin)) {
      spawnManaged('connect-worker', tsxBin, ['watch', 'processes/worker.ts']);
    } else if (fs.existsSync('dist/processes/worker.js')) {
      spawnManaged('connect-worker', process.execPath, ['dist/processes/worker.js']);
    }
  } else {
    console.log('[Connect] Reusing running connect-worker');
  }

  const nextBin = binPath('next');
  if (mode === 'dev') {
    spawnManaged('connect-web', nextBin, ['dev', '-H', host, '-p', String(webPort)]);
  } else {
    spawnManaged('connect-web', nextBin, ['start', '-H', host, '-p', String(webPort)]);
  }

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
        const docsChild = spawn(
          vitepressBin,
          ['dev', 'docs', '--host', host, '--port', String(docsPort)],
          {
            env: { ...sharedEnv, CONNECT_DOCS_BASE: baseWithSlash },
            stdio: 'inherit',
            shell: false,
          },
        );
        docsChild.on('exit', (code) => {
          if (code !== null && code !== 0) {
            console.error(`[connect-docs] exited with code ${code}`);
          }
        });
        children.push({ label: 'connect-docs', child: docsChild });
      } else {
        console.log(`[Connect] Reusing running connect-docs on ${host}:${docsPort}`);
      }
    }
  }

  console.log(`\n[Connect] Dashboard: http://${host}:${webPort}`);
  console.log(`[Connect] Gateway:   http://${host}:${gatewayPort}`);
  if (docsUrl) {
    console.log(`[Connect] Docs:      ${docsUrl}`);
  }

  const shutdown = () => {
    console.log('\n[Connect] Shutting down all managed processes…');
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
}

main().catch((err) => {
  console.error('[Connect] Launcher error:', err);
  process.exit(1);
});
