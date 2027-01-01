import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { DEFAULT_HOST, DEFAULT_WEB_PORT } from '@/config/constants';
import { ensureDatabaseReady } from '@/server/database/migrate';
import { loadOrInitializeMasterKey } from '@/server/encryption/key-store';
import { ensureAppDirectories } from '@/server/storage/paths';

const paths = ensureAppDirectories();
loadOrInitializeMasterKey();
ensureDatabaseReady();

const pm2Bin = path.resolve(process.cwd(), 'node_modules', '.bin', process.platform === 'win32' ? 'pm2.cmd' : 'pm2');
const res = spawnSync(pm2Bin, ['start', 'ecosystem.config.cjs'], {
  env: { ...process.env, PM2_HOME: paths.pm2Home },
  stdio: 'inherit',
});

if (res.status !== 0) {
  console.error('Failed to start HostQubix Connect via isolated PM2.');
  process.exit(res.status ?? 1);
}

const host = process.env.HOSTQUBIX_HOST || DEFAULT_HOST;
const port = process.env.HOSTQUBIX_WEB_PORT || String(DEFAULT_WEB_PORT);
console.log(`\nHostQubix Connect started. Open http://${host}:${port}`);
