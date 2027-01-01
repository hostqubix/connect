import { ensureDatabaseReady } from '@/server/database/migrate';
import { loadOrInitializeMasterKey } from '@/server/encryption/key-store';
import { detectCloudflared } from '@/server/cloudflared/manager';
import { detectPlatformCapabilities } from '@/server/platforms';
import { ensureAppDirectories } from '@/server/storage/paths';

const paths = ensureAppDirectories();
const key = loadOrInitializeMasterKey();
ensureDatabaseReady();
const caps = detectPlatformCapabilities(paths.root);
const cf = detectCloudflared();

console.log('HostQubix Connect Setup Initialized');
console.log(`  OS/Arch:       ${caps.osName} (${caps.arch})`);
console.log(`  Node.js:       ${caps.nodeVersion}`);
console.log(`  Data Dir:      ${paths.root}`);
console.log(`  Database:      ${paths.databaseFile}`);
console.log(`  Master Key:    ${key.keyId} (${key.source})`);
console.log(`  cloudflared:   ${cf.installed ? `${cf.version} (${cf.executablePath})` : 'Not installed'}`);
console.log(`  PM2:           ${caps.hasPm2Binary ? 'Available' : 'Local package required'}`);
console.log('\nNext step: run `pnpm dev` (development) or `pnpm build && pnpm start` (production).');
