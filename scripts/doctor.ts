import { runDiagnosticSuite } from '@/server/diagnostics/runner';
import { ensureDatabaseReady } from '@/server/database/migrate';
import { getMasterKeyStatus } from '@/server/encryption/key-store';
import { ensureAppDirectories } from '@/server/storage/paths';

async function main() {
  const paths = ensureAppDirectories();
  ensureDatabaseReady();
  const key = getMasterKeyStatus();
  console.log('=== HostQubix Connect Doctor ===');
  console.log(`Data Directory: ${paths.root}`);
  console.log(`Database File:  ${paths.databaseFile}`);
  console.log(`Master Key:     ${key.initialized ? `Initialized (${key.keyId}, ${key.source})` : 'Missing'}`);
  console.log('');

  const results = await runDiagnosticSuite();
  for (const r of results) {
    const icon = r.status === 'pass' ? 'PASS' : r.status === 'warn' ? 'WARN' : 'FAIL';
    console.log(`[${icon}] ${r.checkType.padEnd(16)} ${r.summary} (${r.durationMs}ms)`);
    if (r.remediation) console.log(`       Remediation: ${r.remediation}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
