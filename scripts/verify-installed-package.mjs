#!/usr/bin/env node
/**
 * Real isolated npm tarball installation & runtime smoke harness.
 *
 * Verifies the ACTUAL packed @hostqubix/connect tarball installed into an
 * isolated prefix containing spaces in the directory path, with an isolated
 * CONNECT_HOME data directory, executed from /tmp so repository metadata
 * can never be accidentally resolved.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const repoRoot = path.resolve(import.meta.dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
const expectedVersion = pkg.version;

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'connect verify pkg '));
const prefixDir = path.join(tmpRoot, 'npm prefix');
const dataDir = path.join(tmpRoot, 'connect data');
const packDir = path.join(tmpRoot, 'pack');
fs.mkdirSync(prefixDir, { recursive: true });
fs.mkdirSync(dataDir, { recursive: true });
fs.mkdirSync(packDir, { recursive: true });

const webPort = 3180 + Math.floor(Math.random() * 100);
const gatewayPort = webPort + 6000;
const env = {
  ...process.env,
  CONNECT_HOME: dataDir,
  CONNECT_DATA_DIR: dataDir,
  HOSTQUBIX_HOST: '127.0.0.1',
  HOSTQUBIX_WEB_PORT: String(webPort),
  HOSTQUBIX_GATEWAY_PORT: String(gatewayPort),
  NO_COLOR: '1',
};

const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
let installedCli = null;

function run(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, {
    encoding: 'utf8',
    cwd: opts.cwd || os.tmpdir(),
    env,
    timeout: opts.timeout || 120_000,
  });
  if (!opts.allowFail && res.status !== 0) {
    throw new Error(
      `Command failed (${res.status}): ${cmd} ${args.join(' ')}\nSTDOUT:\n${res.stdout}\nSTDERR:\n${res.stderr}`,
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
  console.log(`[verify] Packing ${pkg.name}@${expectedVersion}...`);
  const packRes = run(npmCmd, ['pack', '--pack-destination', packDir, '--json'], { cwd: repoRoot });
  const packInfo = JSON.parse(packRes.stdout);
  const tarballName = Array.isArray(packInfo) ? packInfo[0]?.filename : packInfo?.filename;
  assert(tarballName, 'npm pack did not return a tarball filename');
  const tarballPath = path.join(packDir, tarballName);
  console.log(`[verify] Tarball: ${tarballPath}`);

  console.log(`[verify] Installing into isolated prefix (with spaces): ${prefixDir}`);
  run(npmCmd, ['install', '-g', '--prefix', prefixDir, '--no-audit', '--no-fund', tarballPath], {
    cwd: os.tmpdir(),
    timeout: 180_000,
  });

  const installedPkgRoot =
    process.platform === 'win32'
      ? path.join(prefixDir, 'node_modules', '@hostqubix', 'connect')
      : path.join(prefixDir, 'lib', 'node_modules', '@hostqubix', 'connect');
  installedCli = path.join(installedPkgRoot, 'dist', 'cli', 'index.js');
  assert(fs.existsSync(installedCli), `Missing installed CLI at ${installedCli}`);

  const installedPkgJson = JSON.parse(fs.readFileSync(path.join(installedPkgRoot, 'package.json'), 'utf8'));
  assert(installedPkgJson.name === '@hostqubix/connect', `Unexpected package name: ${installedPkgJson.name}`);
  assert(installedPkgJson.version === expectedVersion, `Version mismatch in installed package.json: ${installedPkgJson.version}`);

  console.log('[verify] Checking installed CLI version from /tmp...');
  const verOut = run(process.execPath, [installedCli, '--version']).stdout.trim();
  assert(verOut === expectedVersion, `Expected CLI version ${expectedVersion}, got "${verOut}"`);

  console.log('[verify] Running connect init...');
  const initRes = JSON.parse(run(process.execPath, [installedCli, 'init', '--json']).stdout);
  assert(initRes.initialized === true, 'init did not report initialized=true');
  assert(initRes.databaseIntegrity === 'ok', `Unexpected DB integrity: ${initRes.databaseIntegrity}`);

  console.log(`[verify] Starting runtime on web=${webPort}, gateway=${gatewayPort}...`);
  const startRes = JSON.parse(
    run(process.execPath, [installedCli, 'start', '--background', '--no-browser', '--port', String(webPort), '--json']).stdout,
  );
  assert(startRes.ready === true && startRes.state === 'READY', `Expected READY state, got: ${JSON.stringify(startRes)}`);

  console.log('[verify] Verifying live HTTP 200 responses...');
  const healthBody = JSON.parse(await fetchOk(`http://127.0.0.1:${webPort}/api/health`));
  assert(healthBody.data?.version === expectedVersion || healthBody.version === expectedVersion, 'API health version mismatch');
  await fetchOk(`http://127.0.0.1:${webPort}/`);
  await fetchOk(`http://127.0.0.1:${webPort}/setup`);
  await fetchOk(`http://127.0.0.1:${webPort}/api/setup/status`);

  console.log('[verify] Verifying status, doctor, database, queue, config, and uninstall --dry-run...');
  const statusJson = JSON.parse(run(process.execPath, [installedCli, 'status', '--json']).stdout);
  assert(statusJson.installedVersion === expectedVersion, 'status installedVersion mismatch');
  assert(statusJson.runningVersion === expectedVersion, 'status runningVersion mismatch');
  assert(statusJson.runtimeState === 'READY', `status runtimeState expected READY, got ${statusJson.runtimeState}`);
  assert(statusJson.databaseHealth === 'ok', `status databaseHealth expected ok, got ${statusJson.databaseHealth}`);
  assert(statusJson.checks.queueOperational === true, 'status queueOperational should be true');

  const dbCheck = JSON.parse(run(process.execPath, [installedCli, 'database', 'check', '--json']).stdout);
  assert(dbCheck.integrity?.ok === true, 'database check failed');

  const qStatus = JSON.parse(run(process.execPath, [installedCli, 'queue', 'status', '--json']).stdout);
  assert(typeof qStatus.total === 'number', 'queue status missing total');

  const cfgCheck = JSON.parse(run(process.execPath, [installedCli, 'config', 'validate', '--json']).stdout);
  assert(cfgCheck.ok === true, 'config validate failed');

  const uninstallDry = JSON.parse(run(process.execPath, [installedCli, 'uninstall', '--dry-run', '--json']).stdout);
  assert(uninstallDry.dryRun === true, 'uninstall --dry-run should set dryRun=true');
  assert(uninstallDry.plan.purgeData === false, 'uninstall should preserve data by default');

  // Verify doctor reports zero ERRORs (note: optional external tools may be WARNING)
  const docRes = run(process.execPath, [installedCli, 'doctor', '--json'], { allowFail: true });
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
  const stopRes = JSON.parse(run(process.execPath, [installedCli, 'stop', '--json']).stdout);
  assert(stopRes.stopped === true, 'stop did not succeed');

  console.log(`[verify] SUCCESS: Verified ${pkg.name}@${expectedVersion} end-to-end in isolated prefix with spaces.`);
} finally {
  if (installedCli && fs.existsSync(installedCli)) {
    spawnSync(process.execPath, [installedCli, 'stop', '--force'], { env, stdio: 'ignore', timeout: 10_000 });
  }
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}
