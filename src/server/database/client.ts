import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import * as schema from './schema';
import { ensureAppDirectories, getAppPaths } from '@/server/storage/paths';

export type AppDatabase = BetterSQLite3Database<typeof schema>;

export interface DbInstance {
  sqlite: Database.Database;
  db: AppDatabase;
  filePath: string;
}

const globalForDb = globalThis as unknown as {
  __hostqubixDb?: DbInstance;
};

export function configureSqlitePragmas(sqlite: Database.Database): void {
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('foreign_keys = ON');
  sqlite.pragma('busy_timeout = 5000');
  sqlite.pragma('synchronous = NORMAL');
  sqlite.pragma('temp_store = MEMORY');
  sqlite.pragma('cache_size = -16000'); // ~16 MiB
}

export function createDatabaseInstance(dbFilePath: string): DbInstance {
  if (dbFilePath !== ':memory:') {
    const dir = path.dirname(dbFilePath);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  const sqlite = new Database(dbFilePath);
  configureSqlitePragmas(sqlite);
  const db = drizzle(sqlite, { schema });
  return { sqlite, db, filePath: dbFilePath };
}

export function getDatabase(): DbInstance {
  if (globalForDb.__hostqubixDb && globalForDb.__hostqubixDb.sqlite.open) {
    return globalForDb.__hostqubixDb;
  }
  const paths = ensureAppDirectories();
  const instance = createDatabaseInstance(paths.databaseFile);
  globalForDb.__hostqubixDb = instance;
  return instance;
}

export function getDb(): AppDatabase {
  return getDatabase().db;
}

export function getSqlite(): Database.Database {
  return getDatabase().sqlite;
}

export function closeDatabase(): void {
  if (globalForDb.__hostqubixDb) {
    try {
      if (globalForDb.__hostqubixDb.sqlite.open) {
        globalForDb.__hostqubixDb.sqlite.close();
      }
    } finally {
      globalForDb.__hostqubixDb = undefined;
    }
  }
}

export function resetGlobalDatabaseForTest(dbFilePath: string): DbInstance {
  closeDatabase();
  const instance = createDatabaseInstance(dbFilePath);
  globalForDb.__hostqubixDb = instance;
  return instance;
}

export function checkDatabaseIntegrity(sqlite: Database.Database = getSqlite()): {
  ok: boolean;
  result: string;
} {
  const row = sqlite.pragma('integrity_check', { simple: true }) as string;
  return { ok: row === 'ok', result: row };
}

export function getDatabaseFileSizeBytes(customDataDir?: string): number {
  const paths = getAppPaths(customDataDir);
  let total = 0;
  for (const suffix of ['', '-wal', '-shm']) {
    const file = `${paths.databaseFile}${suffix}`;
    if (fs.existsSync(file)) {
      total += fs.statSync(file).size;
    }
  }
  return total;
}

export function checkpointWal(
  mode: 'PASSIVE' | 'FULL' | 'RESTART' | 'TRUNCATE' = 'PASSIVE',
  sqlite: Database.Database = getSqlite(),
): void {
  sqlite.pragma(`wal_checkpoint(${mode})`);
}
