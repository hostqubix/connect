import { spawn } from 'node:child_process';
import path from 'node:path';
import { resolvePackageRoot, stopRunningSupervisor } from '@/server/runtime/supervisor';
import { ensureAppDirectories } from '@/server/storage/paths';

async function main() {
  await stopRunningSupervisor({ timeoutMs: 15_000 });
  const paths = ensureAppDirectories();
  const cliEntry = path.resolve(resolvePackageRoot(), 'dist', 'cli', 'index.js');
  const child = spawn(process.execPath, [cliEntry, 'runtime', 'run'], {
    cwd: resolvePackageRoot(),
    detached: true,
    stdio: 'ignore',
    shell: false,
    env: { ...process.env, CONNECT_HOME: paths.root },
  });
  child.unref();
  console.log(`Restarted HostQubix Connect runtime supervisor (PID ${child.pid}).`);
}

main().catch((err) => {
  console.error('Failed to restart Connect:', (err as Error).message);
  process.exit(1);
});
