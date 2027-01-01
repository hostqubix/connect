import { collectStorageOverview, createConsistentBackup, runRetentionCleanup } from '@/server/storage/maintenance';
import { ensureDatabaseReady } from '@/server/database/migrate';

async function main() {
  ensureDatabaseReady();
  const cmd = process.argv[2] || 'overview';
  if (cmd === 'cleanup') {
    const res = runRetentionCleanup();
    console.log(JSON.stringify(res, null, 2));
  } else if (cmd === 'backup') {
    const res = await createConsistentBackup();
    console.log(JSON.stringify(res, null, 2));
  } else {
    const res = collectStorageOverview();
    console.log(JSON.stringify(res, null, 2));
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
