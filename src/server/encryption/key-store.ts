import crypto from 'node:crypto';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { ensureAppDirectories, getAppPaths, writeProtectedFile } from '@/server/storage/paths';

const KEYCHAIN_SERVICE = 'HostQubix Connect Master Key';
const KEYCHAIN_ACCOUNT = 'hostqubix-connect';

export interface StoredKeyMaterial {
  keyId: string;
  key: Buffer;
  source: 'env' | 'macos-keychain' | 'linux-secret-service' | 'key-file';
}

function parseKeyBuffer(raw: string): Buffer | null {
  const trimmed = raw.trim();
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, 'hex');
  }
  try {
    const decoded = Buffer.from(trimmed, 'base64');
    if (decoded.length === 32) return decoded;
  } catch {
    // ignore invalid base64
  }
  return null;
}

function computeKeyId(key: Buffer): string {
  return crypto.createHash('sha256').update(key).digest('hex').slice(0, 16);
}

function tryReadMacKeychain(): Buffer | null {
  if (process.platform !== 'darwin') return null;
  if (process.env.HOSTQUBIX_DISABLE_KEYCHAIN === 'true') return null;
  try {
    const res = spawnSync(
      'security',
      ['find-generic-password', '-s', KEYCHAIN_SERVICE, '-a', KEYCHAIN_ACCOUNT, '-w'],
      { encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] },
    );
    if (res.status === 0 && res.stdout) {
      return parseKeyBuffer(res.stdout);
    }
  } catch {
    // fallback to key file
  }
  return null;
}

function tryWriteMacKeychain(keyHex: string): boolean {
  if (process.platform !== 'darwin') return false;
  if (process.env.HOSTQUBIX_DISABLE_KEYCHAIN === 'true') return false;
  try {
    const res = spawnSync(
      'security',
      ['add-generic-password', '-U', '-s', KEYCHAIN_SERVICE, '-a', KEYCHAIN_ACCOUNT, '-w', keyHex],
      { encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'ignore', 'ignore'] },
    );
    return res.status === 0;
  } catch {
    return false;
  }
}

function tryReadLinuxSecretService(): Buffer | null {
  if (process.platform !== 'linux') return null;
  if (process.env.HOSTQUBIX_DISABLE_KEYCHAIN === 'true') return null;
  try {
    const res = spawnSync(
      'secret-tool',
      ['lookup', 'application', 'hostqubix-connect', 'key', 'master'],
      { encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] },
    );
    if (res.status === 0 && res.stdout) {
      return parseKeyBuffer(res.stdout);
    }
  } catch {
    // headless linux without libsecret
  }
  return null;
}

function readKeyFile(keyFilePath: string): Buffer | null {
  if (!fs.existsSync(keyFilePath)) return null;
  const content = fs.readFileSync(keyFilePath, 'utf8');
  return parseKeyBuffer(content);
}

let cachedMaterial: StoredKeyMaterial | null = null;

export function clearKeyCache(): void {
  cachedMaterial = null;
}

export function loadOrInitializeMasterKey(customDataDir?: string): StoredKeyMaterial {
  if (cachedMaterial && !customDataDir) {
    return cachedMaterial;
  }

  // 1. Explicit env override
  const envKeyRaw = process.env.HOSTQUBIX_ENCRYPTION_KEY;
  if (envKeyRaw) {
    const envKey = parseKeyBuffer(envKeyRaw);
    if (!envKey) {
      throw new Error(
        'HOSTQUBIX_ENCRYPTION_KEY must be a 32-byte key encoded as 64 hex chars or base64.',
      );
    }
    const material: StoredKeyMaterial = {
      keyId: computeKeyId(envKey),
      key: envKey,
      source: 'env',
    };
    if (!customDataDir) cachedMaterial = material;
    return material;
  }

  const paths = ensureAppDirectories(customDataDir);

  // 2. Check existing restricted key file first for deterministic cross-process sharing
  // (web, worker, gateway all share the same data dir without interactive keychain prompts)
  const fileKey = readKeyFile(paths.keyFile);
  if (fileKey) {
    const material: StoredKeyMaterial = {
      keyId: computeKeyId(fileKey),
      key: fileKey,
      source: 'key-file',
    };
    if (!customDataDir) cachedMaterial = material;
    return material;
  }

  // 3. Check OS-native keychain
  const macKey = tryReadMacKeychain();
  if (macKey) {
    const material: StoredKeyMaterial = {
      keyId: computeKeyId(macKey),
      key: macKey,
      source: 'macos-keychain',
    };
    if (!customDataDir) cachedMaterial = material;
    return material;
  }

  const linuxKey = tryReadLinuxSecretService();
  if (linuxKey) {
    const material: StoredKeyMaterial = {
      keyId: computeKeyId(linuxKey),
      key: linuxKey,
      source: 'linux-secret-service',
    };
    if (!customDataDir) cachedMaterial = material;
    return material;
  }

  // 4. Generate a fresh 256-bit cryptographically secure key and persist outside SQLite
  const generated = crypto.randomBytes(32);
  const keyHex = generated.toString('hex');

  let source: StoredKeyMaterial['source'] = 'key-file';
  writeProtectedFile(paths.keyFile, `${keyHex}\n`);

  // Also attempt to store a copy in macOS Keychain when available
  if (process.platform === 'darwin' && tryWriteMacKeychain(keyHex)) {
    source = 'macos-keychain';
  }

  const material: StoredKeyMaterial = {
    keyId: computeKeyId(generated),
    key: generated,
    source,
  };
  if (!customDataDir) cachedMaterial = material;
  return material;
}

export function getMasterKeyStatus(customDataDir?: string): {
  initialized: boolean;
  keyId: string | null;
  source: StoredKeyMaterial['source'] | 'missing';
  keyFilePath: string;
} {
  const paths = getAppPaths(customDataDir);
  if (process.env.HOSTQUBIX_ENCRYPTION_KEY) {
    const key = parseKeyBuffer(process.env.HOSTQUBIX_ENCRYPTION_KEY);
    return {
      initialized: Boolean(key),
      keyId: key ? computeKeyId(key) : null,
      source: key ? 'env' : 'missing',
      keyFilePath: paths.keyFile,
    };
  }
  const fileKey = readKeyFile(paths.keyFile);
  if (fileKey) {
    return {
      initialized: true,
      keyId: computeKeyId(fileKey),
      source: 'key-file',
      keyFilePath: paths.keyFile,
    };
  }
  return {
    initialized: false,
    keyId: null,
    source: 'missing',
    keyFilePath: paths.keyFile,
  };
}

export function rotateMasterKeyFile(
  newKey?: Buffer,
  customDataDir?: string,
): { previous: StoredKeyMaterial; next: StoredKeyMaterial } {
  const previous = loadOrInitializeMasterKey(customDataDir);
  const keyBytes = newKey ?? crypto.randomBytes(32);
  if (keyBytes.length !== 32) {
    throw new Error('New master key must be exactly 32 bytes (256 bits).');
  }
  const paths = ensureAppDirectories(customDataDir);
  const archiveFile = `${paths.keyFile}.${previous.keyId}.bak`;
  writeProtectedFile(archiveFile, `${previous.key.toString('hex')}\n`);
  writeProtectedFile(paths.keyFile, `${keyBytes.toString('hex')}\n`);
  const next: StoredKeyMaterial = {
    keyId: computeKeyId(keyBytes),
    key: keyBytes,
    source: 'key-file',
  };
  if (!customDataDir) cachedMaterial = next;
  return { previous, next };
}
