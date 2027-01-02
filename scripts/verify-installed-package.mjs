#!/usr/bin/env node
/**
 * Real isolated global npm tarball installation & runtime smoke harness.
 *
 * Verifies the ACTUAL packed @hostqubix/connect tarball installed globally into
 * an isolated npm prefix containing spaces in the directory path, with an
 * isolated CONNECT_HOME data directory, invoking the real global `connect`
 * executable link from /tmp so repository metadata can never be resolved.
 *
 * Optional flags:
 *   --tarball <path>  Use an already-packed tarball instead of running npm pack
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const repoRoot = path.resolve(import.meta.dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
const expectedVersion = pkg.version;

const args = process.argv.slice(2);
const tarballFlagIdx = args.indexOf('--tarball');
const providedTarball = tarballFlagIdx >= 0 ? args[tarballFlagIdx + 1] : null;

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'connect verify pkg '));
const prefixDir = path.join(tmpRoot, 'npm prefix');
const dataDir = path.join(tmpRoot, 'connect data');
const packDir = path.join(tmpRoot, 'pack');
fs.mkdirSync(prefixDir, { recursive: true });
fs.mkdirSync(dataDir, { recursive: true });
fs.mkdirSync(packDir, { recursive: true });

const webPort = 3180 + Math.floor(Math.random() * 100);
const gatewayPort = webPort + 6000;
const mailPort = 2025 + Math.floor(Math.random() * 200);
const env = {
  ...process.env,
  CONNECT_HOME: dataDir,
  CONNECT_DATA_DIR: dataDir,
  HOSTQUBIX_HOST: '127.0.0.1',
  HOSTQUBIX_WEB_PORT: String(webPort),
  HOSTQUBIX_GATEWAY_PORT: String(gatewayPort),
  CONNECT_MAIL_PORT: String(mailPort),
  NO_COLOR: '1',
};

const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
let installedCli = null;
let globalBin = null;

function run(cmd, cmdArgs, opts = {}) {
  const res = spawnSync(cmd, cmdArgs, {
    encoding: 'utf8',
    cwd: opts.cwd || os.tmpdir(),
    env,
    timeout: opts.timeout || 120_000,
    shell: process.platform === 'win32' && cmd.endsWith('.cmd'),
  });
  if (!opts.allowFail && res.status !== 0) {
    throw new Error(
      `Command failed (${res.status}): ${cmd} ${cmdArgs.join(' ')}\nSTDOUT:\n${res.stdout}\nSTDERR:\n${res.stderr}`,
    );
  }
  return res;
}

function assert(cond, msg) {
  if (!cond) throw new Error(`Assertion failed: ${msg}`);
}

async function fetchOk(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
  const body = await res.text();
  if (res.status !== 200) {
    throw new Error(`Expected HTTP 200 from ${url}, received ${res.status}\nBody snippet: ${body.slice(0, 400)}`);
  }
  if (body.includes('better-sqlite3-')) {
    throw new Error(`Found broken Turbopack hashed external module reference in response from ${url}`);
  }
  return body;
}

try {
  let tarballPath;
  if (providedTarball) {
    tarballPath = path.resolve(providedTarball);
    assert(fs.existsSync(tarballPath), `Provided tarball not found: ${tarballPath}`);
    console.log(`[verify] Using provided tarball: ${tarballPath}`);
  } else {
    console.log(`[verify] Packing ${pkg.name}@${expectedVersion}...`);
    const packRes = run(npmCmd, ['pack', '--pack-destination', packDir, '--json'], { cwd: repoRoot });
    const packInfo = JSON.parse(packRes.stdout);
    const entry = Array.isArray(packInfo) ? packInfo[0] : packInfo;
    const tarballName = entry?.filename;
    assert(tarballName, 'npm pack did not return a tarball filename');
    tarballPath = path.join(packDir, tarballName);

    const packedFiles = new Set((entry?.files || []).map((f) => f.path));
    const requiredFiles = [
      'dist/cli/index.js',
      'dist/cli/tui.mjs',
      'dist/processes/worker.js',
      'dist/processes/gateway.js',
      'dist/processes/mail.js',
      '.next/BUILD_ID',
      'drizzle/meta/_journal.json',
      'public/connect-logo.png',
      'resources/services/linux/hostqubix-connect.service.template',
      'resources/services/macos/com.hostqubix.connect.plist.template',
      'resources/services/windows/HostQubixConnect.xml.template',
      'LICENSE',
      'README.md',
    ];
    for (const req of requiredFiles) {
      assert(packedFiles.has(req), `Tarball is missing required file: ${req}`);
    }
    const forbiddenMatchers = [
      /^\.env($|\.)/,
      /\.sqlite(-wal|-shm)?$/,
      /\.tgz$/,
      /^\.next\/cache\//,
      /^\.next\/types\//,
      /^docs\/internal\//,
    ];
    for (const file of packedFiles) {
      for (const rx of forbiddenMatchers) {
        assert(!rx.test(file), `Tarball contains forbidden artifact: ${file}`);
      }
    }
    console.log(`[verify] Tarball contents verified (${packedFiles.size} entries): ${tarballPath}`);
  }

  console.log(`[verify] Installing globally into isolated prefix (with spaces): ${prefixDir}`);
  run(npmCmd, ['install', '-g', '--prefix', prefixDir, '--no-audit', '--no-fund', tarballPath], {
    cwd: os.tmpdir(),
    timeout: 180_000,
  });

  const installedPkgRoot =
    process.platform === 'win32'
      ? path.join(prefixDir, 'node_modules', '@hostqubix', 'connect')
      : path.join(prefixDir, 'lib', 'node_modules', '@hostqubix', 'connect');
  installedCli = path.join(installedPkgRoot, 'dist', 'cli', 'index.js');
  globalBin =
    process.platform === 'win32'
      ? path.join(prefixDir, 'connect.cmd')
      : path.join(prefixDir, 'bin', 'connect');

  assert(fs.existsSync(installedCli), `Missing installed CLI at ${installedCli}`);
  assert(fs.existsSync(globalBin), `Missing global executable link at ${globalBin}`);

  // Verify shebang and LF line endings on CLI entry point
  const cliHead = fs.readFileSync(installedCli, 'utf8').slice(0, 80);
  assert(cliHead.startsWith('#!/usr/bin/env node\n'), `Unexpected CLI shebang/EOL: ${JSON.stringify(cliHead.slice(0, 30))}`);

  // Verify required runtime bundles are installed in the global package directory
  for (const rel of [
    'dist/cli/tui.mjs',
    'dist/processes/worker.js',
    'dist/processes/gateway.js',
    'dist/processes/mail.js',
    '.next/BUILD_ID',
    'drizzle/meta/_journal.json',
  ]) {
    assert(fs.existsSync(path.join(installedPkgRoot, rel)), `Missing installed asset: ${rel}`);
  }

  const installedPkgJson = JSON.parse(fs.readFileSync(path.join(installedPkgRoot, 'package.json'), 'utf8'));
  assert(installedPkgJson.name === '@hostqubix/connect', `Unexpected package name: ${installedPkgJson.name}`);
  assert(installedPkgJson.version === expectedVersion, `Version mismatch in installed package.json: ${installedPkgJson.version}`);

  console.log('[verify] Testing global `connect` executable link from /tmp...');
  const verOut = run(globalBin, ['--version']).stdout.trim();
  assert(verOut === expectedVersion, `Expected global connect --version ${expectedVersion}, got "${verOut}"`);

  const helpOut = run(globalBin, ['--help']).stdout;
  assert(helpOut.includes('HostQubix Connect CLI'), 'connect --help missing expected header');

  const mailHelpOut = run(globalBin, ['mail', '--help']).stdout;
  assert(mailHelpOut.includes('connect mail'), 'connect mail --help missing expected usage');

  const clearDry = JSON.parse(run(globalBin, ['clear', '--dry-run', '--json']).stdout);
  assert(Array.isArray(clearDry.cleared), 'connect clear --dry-run --json missing cleared array');

  console.log('[verify] Running connect init...');
  const initRes = JSON.parse(run(globalBin, ['init', '--json']).stdout);
  assert(initRes.initialized === true, 'init did not report initialized=true');
  assert(initRes.databaseIntegrity === 'ok', `Unexpected DB integrity: ${initRes.databaseIntegrity}`);
  assert(initRes.dataDir === path.resolve(dataDir), `Data dir should be ${dataDir}, got ${initRes.dataDir}`);

  // Confirm no database/credentials were created inside global node_modules
  assert(!fs.existsSync(path.join(installedPkgRoot, 'database')), 'Database must not be created inside global package dir');
  assert(!fs.existsSync(path.join(installedPkgRoot, 'credentials')), 'Credentials must not be created inside global package dir');

  console.log(`[verify] Starting runtime on web=${webPort}, gateway=${gatewayPort}, mail=${mailPort}...`);
  const startRes = JSON.parse(
    run(globalBin, ['start', '--background', '--no-browser', '--port', String(webPort), '--json']).stdout,
  );
  assert(startRes.ready === true && startRes.state === 'READY', `Expected READY state, got: ${JSON.stringify(startRes)}`);

  console.log('[verify] Verifying live HTTP 200 responses...');
  const healthBody = JSON.parse(await fetchOk(`http://127.0.0.1:${webPort}/api/health`));
  assert(healthBody.data?.version === expectedVersion || healthBody.version === expectedVersion, 'API health version mismatch');
  await fetchOk(`http://127.0.0.1:${webPort}/`);
  await fetchOk(`http://127.0.0.1:${webPort}/setup`);
  await fetchOk(`http://127.0.0.1:${webPort}/api/setup/status`);

  console.log('[verify] Verifying status, doctor, database, queue, config, and uninstall --dry-run...');
  const statusJson = JSON.parse(run(globalBin, ['status', '--json']).stdout);
  assert(statusJson.installedVersion === expectedVersion, 'status installedVersion mismatch');
  assert(statusJson.runningVersion === expectedVersion, 'status runningVersion mismatch');
  assert(statusJson.runtimeState === 'READY', `status runtimeState expected READY, got ${statusJson.runtimeState}`);
  assert(statusJson.databaseHealth === 'ok', `status databaseHealth expected ok, got ${statusJson.databaseHealth}`);
  assert(statusJson.checks.queueOperational === true, 'status queueOperational should be true');

  const dbCheck = JSON.parse(run(globalBin, ['database', 'check', '--json']).stdout);
  assert(dbCheck.integrity?.ok === true, 'database check failed');

  const qStatus = JSON.parse(run(globalBin, ['queue', 'status', '--json']).stdout);
  assert(typeof qStatus.total === 'number', 'queue status missing total');

  const cfgCheck = JSON.parse(run(globalBin, ['config', 'validate', '--json']).stdout);
  assert(cfgCheck.ok === true, 'config validate failed');

  const uninstallDry = JSON.parse(run(globalBin, ['uninstall', '--dry-run', '--json']).stdout);
  assert(uninstallDry.dryRun === true, 'uninstall --dry-run should set dryRun=true');
  assert(uninstallDry.plan.purgeData === false, 'uninstall should preserve data by default');

  // Verify doctor reports summary (optional external tools may be WARNING)
  const docRes = run(globalBin, ['doctor', '--json'], { allowFail: true });
  const docJson = JSON.parse(docRes.stdout);
  assert(docJson.summary && typeof docJson.summary.passed === 'number', 'doctor missing summary');

  // Check logs contain zero missing hashed module errors
  const webLogPath = path.join(dataDir, 'logs', 'web.log');
  if (fs.existsSync(webLogPath)) {
    const webLog = fs.readFileSync(webLogPath, 'utf8');
    assert(!webLog.includes('better-sqlite3-'), `web.log contains hashed better-sqlite3 error:\n${webLog}`);
    assert(!webLog.includes('Could not locate drizzle/'), `web.log contains missing drizzle/ error:\n${webLog}`);
  }

  console.log('[verify] Stopping isolated runtime...');
  const stopRes = JSON.parse(run(globalBin, ['stop', '--json']).stdout);
  assert(stopRes.stopped === true, 'stop did not succeed');

  console.log(`[verify] SUCCESS: Verified global install of ${pkg.name}@${expectedVersion} end-to-end in isolated prefix with spaces.`);
} finally {
  if (globalBin && fs.existsSync(globalBin)) {
    spawnSync(globalBin, ['stop', '--force'], {
      env,
      stdio: 'ignore',
      timeout: 10_000,
      shell: process.platform === 'win32' && globalBin.endsWith('.cmd'),
    });
  } else if (installedCli && fs.existsSync(installedCli)) {
    spawnSync(process.execPath, [installedCli, 'stop', '--force'], { env, stdio: 'ignore', timeout: 10_000 });
  }
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}
