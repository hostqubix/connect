import { ensureDatabaseReady } from '@/server/database/migrate';
import { ensureAppDirectories } from '@/server/storage/paths';

const paths = ensureAppDirectories();
ensureDatabaseReady();
console.log(`Database migrated successfully at ${paths.databaseFile}`);
