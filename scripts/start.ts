import { DEFAULT_HOST, DEFAULT_WEB_PORT } from '@/config/constants';
import { ensureDatabaseReady } from '@/server/database/migrate';
import { loadOrInitializeMasterKey } from '@/server/encryption/key-store';
import { runSupervisor } from '@/server/runtime/supervisor';
import { ensureAppDirectories } from '@/server/storage/paths';

async function main() {
  const paths = ensureAppDirectories();
  loadOrInitializeMasterKey(paths.root);
  ensureDatabaseReady();

  const host = process.env.HOSTQUBIX_HOST || DEFAULT_HOST;
  const webPort = Number(process.env.HOSTQUBIX_WEB_PORT || DEFAULT_WEB_PORT);
  await runSupervisor({ host, webPort, dataDir: paths.root });
}

main().catch((err) => {
  console.error('Failed to start HostQubix Connect:', (err as Error).message);
  process.exit(1);
});
