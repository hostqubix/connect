import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { getAppPaths } from '@/server/storage/paths';

const paths = getAppPaths();
const pm2Bin = path.resolve(process.cwd(), 'node_modules', '.bin', process.platform === 'win32' ? 'pm2.cmd' : 'pm2');

for (const app of ['connect-web', 'connect-worker', 'connect-gateway']) {
  spawnSync(pm2Bin, ['restart', app], {
    env: { ...process.env, PM2_HOME: paths.pm2Home },
    stdio: 'inherit',
  });
}
console.log('Restarted Connect processes.');
