import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface AppPaths {
  root: string;
  configDir: string;
  databaseDir: string;
  databaseFile: string;
  binDir: string;
  credentialsDir: string;
  secretsDir: string;
  connectorsDir: string;
  configurationsDir: string;
  projectsDir: string;
  logsDir: string;
  payloadsDir: string;
  backupsDir: string;
  downloadsDir: string;
  updatesDir: string;
  spoolDir: string;
  runtimeDir: string;
  cacheDir: string;
  certificatesDir: string;
  exportsDir: string;
  documentationDir: string;
  mailDir: string;
  mailRawDir: string;
  mailAttachmentsDir: string;
  mailSpoolDir: string;
  pm2Home: string;
  keyFile: string;
  lockFile: string;
}

const SENSITIVE_DIRS = new Set([
  'credentialsDir',
  'secretsDir',
  'connectorsDir',
  'certificatesDir',
  'backupsDir',
  'payloadsDir',
  'mailDir',
  'mailRawDir',
  'mailAttachmentsDir',
  'mailSpoolDir',
]);

export function resolveLegacyDataDir(platform: NodeJS.Platform = process.platform): string {
  switch (platform) {
    case 'win32': {
      const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
      return path.join(localAppData, 'HostQubix', 'Connect');
    }
    case 'darwin':
      return path.join(os.homedir(), 'Library', 'Application Support', 'HostQubix', 'Connect');
    default: {
      const xdg = process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
      return path.join(xdg, 'hostqubix-connect');
    }
  }
}

export function resolveDefaultDataDir(platform: NodeJS.Platform = process.platform): string {
  if (process.env.CONNECT_HOME && process.env.CONNECT_HOME.trim().length > 0) {
    return path.resolve(process.env.CONNECT_HOME.trim());
  }
  if (process.env.CONNECT_DATA_DIR && process.env.CONNECT_DATA_DIR.trim().length > 0) {
    return path.resolve(process.env.CONNECT_DATA_DIR.trim());
  }
  if (process.env.HOSTQUBIX_DATA_DIR && process.env.HOSTQUBIX_DATA_DIR.trim().length > 0) {
    return path.resolve(process.env.HOSTQUBIX_DATA_DIR.trim());
  }

  let primary: string;
  switch (platform) {
    case 'win32': {
      const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
      primary = path.join(localAppData, 'Connect');
      break;
    }
    case 'darwin':
      primary = path.join(os.homedir(), 'Library', 'Application Support', 'Connect');
      break;
    default: {
      const xdg = process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
      primary = path.join(xdg, 'connect');
      break;
    }
  }

  // Safely preserve existing HostQubix Connect data directory without losing data or keys
  const legacy = resolveLegacyDataDir(platform);
  const primaryHasDb = fs.existsSync(path.join(primary, 'database', 'connect.sqlite'));
  const legacyHasDb = fs.existsSync(path.join(legacy, 'database', 'connect.sqlite'));
  if (!primaryHasDb && legacyHasDb) {
    return legacy;
  }
  return primary;
}

export function getAppPaths(customRoot?: string): AppPaths {
  const root = customRoot ? path.resolve(customRoot) : resolveDefaultDataDir();
  const databaseDir = path.join(root, 'database');
  const credentialsDir = path.join(root, 'credentials');
  const runtimeDir = path.join(root, 'runtime');
  const databaseFile = process.env.HOSTQUBIX_DB_PATH
    ? path.resolve(process.env.HOSTQUBIX_DB_PATH)
    : path.join(databaseDir, 'connect.sqlite');

  return {
    root,
    configDir: path.join(root, 'config'),
    databaseDir: path.dirname(databaseFile),
    databaseFile,
    binDir: path.join(root, 'bin'),
    credentialsDir,
    secretsDir: path.join(root, 'secrets'),
    connectorsDir: path.join(root, 'connectors'),
    configurationsDir: path.join(root, 'configurations'),
    projectsDir: path.join(root, 'projects'),
    logsDir: path.join(root, 'logs'),
    payloadsDir: path.join(root, 'payloads'),
    backupsDir: path.join(root, 'backups'),
    downloadsDir: path.join(root, 'downloads'),
    updatesDir: path.join(root, 'updates'),
    spoolDir: path.join(root, 'spool'),
    runtimeDir,
    cacheDir: path.join(root, 'cache'),
    certificatesDir: path.join(root, 'certificates'),
    exportsDir: path.join(root, 'exports'),
    documentationDir: path.join(root, 'documentation'),
    mailDir: path.join(root, 'mail'),
    mailRawDir: path.join(root, 'mail', 'raw'),
    mailAttachmentsDir: path.join(root, 'mail', 'attachments'),
    mailSpoolDir: path.join(root, 'mail', 'spool'),
    pm2Home: path.join(runtimeDir, 'pm2'),
    keyFile: path.join(credentialsDir, 'master.key'),
    lockFile: path.join(runtimeDir, 'app.lock'),
  };
}

export function ensureAppDirectories(customRoot?: string): AppPaths {
  const paths = getAppPaths(customRoot);
  const dirs: Array<[keyof AppPaths, string]> = [
    ['root', paths.root],
    ['configDir', paths.configDir],
    ['databaseDir', paths.databaseDir],
    ['binDir', paths.binDir],
    ['credentialsDir', paths.credentialsDir],
    ['secretsDir', paths.secretsDir],
    ['connectorsDir', paths.connectorsDir],
    ['configurationsDir', paths.configurationsDir],
    ['projectsDir', paths.projectsDir],
    ['logsDir', paths.logsDir],
    ['payloadsDir', paths.payloadsDir],
    ['backupsDir', paths.backupsDir],
    ['downloadsDir', paths.downloadsDir],
    ['updatesDir', paths.updatesDir],
    ['spoolDir', paths.spoolDir],
    ['runtimeDir', paths.runtimeDir],
    ['cacheDir', paths.cacheDir],
    ['certificatesDir', paths.certificatesDir],
    ['exportsDir', paths.exportsDir],
    ['documentationDir', paths.documentationDir],
    ['mailDir', paths.mailDir],
    ['mailRawDir', paths.mailRawDir],
    ['mailAttachmentsDir', paths.mailAttachmentsDir],
    ['mailSpoolDir', paths.mailSpoolDir],
    ['pm2Home', paths.pm2Home],
  ];

  for (const [key, dir] of dirs) {
    fs.mkdirSync(dir, { recursive: true, mode: SENSITIVE_DIRS.has(key) ? 0o700 : 0o750 });
    if (process.platform !== 'win32' && SENSITIVE_DIRS.has(key)) {
      try {
        fs.chmodSync(dir, 0o700);
      } catch {
        // Non-fatal on filesystems that don't support POSIX chmod
      }
    }
  }
  return paths;
}

/**
 * Safely resolves a child path inside a base directory, preventing path traversal
 * and rejecting symbolic links that escape the base directory.
 */
export function resolveSafeChildPath(baseDir: string, relativeOrChild: string): string {
  if (!relativeOrChild || relativeOrChild.includes('\0')) {
    throw new Error('Invalid path: empty or contains null byte.');
  }
  const normalizedBase = path.resolve(baseDir);
  const resolved = path.resolve(normalizedBase, relativeOrChild);
  const rel = path.relative(normalizedBase, resolved);

  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Path traversal detected: "${relativeOrChild}" escapes allowed directory.`);
  }

  if (fs.existsSync(normalizedBase) && fs.existsSync(resolved)) {
    const realBase = fs.realpathSync(normalizedBase);
    const realTarget = fs.realpathSync(resolved);
    const realRel = path.relative(realBase, realTarget);
    if (realRel.startsWith('..') || path.isAbsolute(realRel)) {
      throw new Error(`Unsafe symbolic link detected: "${relativeOrChild}" points outside allowed directory.`);
    }
  }
  return resolved;
}

export function writeProtectedFile(filePath: string, content: string | Buffer): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, content, { mode: 0o600 });
  fs.renameSync(tmpPath, filePath);
  if (process.platform !== 'win32') {
    try {
      fs.chmodSync(filePath, 0o600);
    } catch {
      // ignore if unsupported
    }
  }
}

export function getDirectorySizeBytes(dirPath: string): number {
  if (!fs.existsSync(dirPath)) return 0;
  let total = 0;
  const stack = [dirPath];
  while (stack.length > 0) {
    const current = stack.pop();
    if (!current) continue;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const fullPath = path.join(current, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        stack.push(fullPath);
      } else if (entry.isFile()) {
        try {
          total += fs.statSync(fullPath).size;
        } catch {
          // ignore race condition on deleted temp files
        }
      }
    }
  }
  return total;
}
