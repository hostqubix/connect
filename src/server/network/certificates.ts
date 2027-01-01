import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { commandExists } from '@/server/platforms';
import { ensureAppDirectories, getAppPaths } from '@/server/storage/paths';

export interface LocalCertificateRecord {
  domain: string;
  certPath: string;
  keyPath: string;
  createdAt: string;
  expiresAt: string;
  trusted: boolean;
  issuer: string;
}

function getCertsManifestPath(customDataDir?: string): string {
  return path.join(getAppPaths(customDataDir).certificatesDir, 'manifest.json');
}

export function listLocalCertificates(customDataDir?: string): LocalCertificateRecord[] {
  const file = getCertsManifestPath(customDataDir);
  if (!fs.existsSync(file)) return [];
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as LocalCertificateRecord[];
  } catch {
    return [];
  }
}

function saveManifest(records: LocalCertificateRecord[], customDataDir?: string): void {
  const paths = ensureAppDirectories(customDataDir);
  fs.writeFileSync(path.join(paths.certificatesDir, 'manifest.json'), JSON.stringify(records, null, 2), { mode: 0o600 });
}

export function createLocalCertificate(domain: string, customDataDir?: string): LocalCertificateRecord {
  const safeDomain = domain.trim().toLowerCase().replace(/[^a-z0-9.-]/g, '');
  if (!safeDomain) throw new Error('Invalid domain name.');
  const paths = ensureAppDirectories(customDataDir);
  const certPath = path.join(paths.certificatesDir, `${safeDomain}.crt`);
  const keyPath = path.join(paths.certificatesDir, `${safeDomain}.key`);

  if (!commandExists('openssl')) {
    throw new Error('OpenSSL is required to generate local TLS certificates.');
  }

  const res = spawnSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-keyout',
      keyPath,
      '-out',
      certPath,
      '-days',
      '365',
      '-subj',
      `/CN=${safeDomain}`,
      '-addext',
      `subjectAltName=DNS:${safeDomain}`,
    ],
    { encoding: 'utf8', timeout: 15_000 },
  );

  if (res.status !== 0) {
    throw new Error(`OpenSSL certificate generation failed: ${(res.stderr || res.stdout || '').trim()}`);
  }

  if (process.platform !== 'win32') {
    fs.chmodSync(keyPath, 0o600);
    fs.chmodSync(certPath, 0o644);
  }

  const now = new Date();
  const expires = new Date(now.getTime() + 365 * 86_400_000);
  const rec: LocalCertificateRecord = {
    domain: safeDomain,
    certPath,
    keyPath,
    createdAt: now.toISOString(),
    expiresAt: expires.toISOString(),
    trusted: false,
    issuer: 'HostQubix Connect Local Self-Signed',
  };

  const next = [...listLocalCertificates(customDataDir).filter((r) => r.domain !== safeDomain), rec];
  saveManifest(next, customDataDir);
  return rec;
}

export function removeLocalCertificate(domain: string, customDataDir?: string): boolean {
  const safeDomain = domain.trim().toLowerCase();
  const existing = listLocalCertificates(customDataDir);
  const found = existing.find((r) => r.domain === safeDomain);
  if (!found) return false;
  if (fs.existsSync(found.certPath)) fs.rmSync(found.certPath, { force: true });
  if (fs.existsSync(found.keyPath)) fs.rmSync(found.keyPath, { force: true });
  saveManifest(existing.filter((r) => r.domain !== safeDomain), customDataDir);
  return true;
}

export function detectCertificateTools(): { openssl: boolean; mkcert: boolean } {
  return {
    openssl: commandExists('openssl'),
    mkcert: commandExists('mkcert'),
  };
}
