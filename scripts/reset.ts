import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { getAppPaths } from '@/server/storage/paths';
import { performFactoryReset } from '@/server/system/reset';

async function main() {
  const args = process.argv.slice(2);
  const autoConfirm = args.includes('--yes') || args.includes('-y');
  const includeBinaries = args.includes('--include-binaries');
  const includeBackups = args.includes('--include-backups');
  const paths = getAppPaths();

  console.log('=== Connect Factory Reset ===');
  console.log(`Target data directory: ${paths.root}`);
  console.log('This will remove:');
  console.log('  - Administrator accounts, users, and sessions');
  console.log('  - SQLite database, Cloudflare credentials, and connector tokens');
  console.log('  - Application encryption keys');
  console.log('  - Registered projects, monitors, traffic logs, API logs, jobs, and runtime files');
  console.log(`  - App-managed binaries: ${includeBinaries ? 'REMOVE' : 'preserve'}`);
  console.log(`  - App backups:          ${includeBackups ? 'REMOVE' : 'preserve'}`);
  console.log('');
  console.log('Preserved (NEVER deleted):');
  console.log('  - Your project source code & application source code');
  console.log('  - Remote Cloudflare tunnels, DNS records, and zones');
  console.log('  - Independently installed cloudflared & unrelated PM2 processes');
  console.log('');

  if (!autoConfirm) {
    const rl = readline.createInterface({ input, output });
    try {
      const answer = await rl.question('Type "RESET CONNECT" to confirm factory reset: ');
      if (answer.trim() !== 'RESET CONNECT') {
        console.log('Reset cancelled.');
        process.exit(0);
      }
    } finally {
      rl.close();
    }
  }

  const report = performFactoryReset({
    includeBinaries,
    includeBackups,
    stopProcesses: true,
    reinitialize: true,
  });

  console.log('\nFactory reset completed.');
  console.log(`  Removed:    ${report.removedEntries.join(', ') || '(none)'}`);
  console.log(`  Preserved:  ${report.preservedEntries.join(', ') || '(none)'}`);
  console.log(`  Keychain:   ${report.keychainCleared ? 'cleared' : 'unchanged'}`);
  console.log('\nStart Connect with `npm run dev` or `npm start` to run the setup wizard again.');
}

main().catch((err) => {
  console.error('Reset failed:', err);
  process.exit(1);
});
