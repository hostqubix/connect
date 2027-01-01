import fs from 'node:fs';
import path from 'node:path';
import { ensureAppDirectories, getAppPaths } from '@/server/storage/paths';

export interface LocalDomainEntry {
  domain: string;
  targetUrl: string;
  https: boolean;
  createdAt: string;
}

function getDomainsFile(customDataDir?: string): string {
  return path.join(getAppPaths(customDataDir).configDir, 'local-domains.json');
}

export function listLocalDomains(customDataDir?: string): LocalDomainEntry[] {
  const file = getDomainsFile(customDataDir);
  if (!fs.existsSync(file)) return [];
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as LocalDomainEntry[];
  } catch {
    return [];
  }
}

export function saveLocalDomains(entries: LocalDomainEntry[], customDataDir?: string): void {
  const paths = ensureAppDirectories(customDataDir);
  fs.writeFileSync(path.join(paths.configDir, 'local-domains.json'), JSON.stringify(entries, null, 2), { mode: 0o600 });
}

export function addLocalDomain(entry: Omit<LocalDomainEntry, 'createdAt'>, customDataDir?: string): LocalDomainEntry {
  const domain = entry.domain.trim().toLowerCase();
  if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/.test(domain)) {
    throw new Error(`Invalid domain name "${entry.domain}".`);
  }
  const url = new URL(entry.targetUrl);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('Target URL must use http:// or https://.');
  }
  const existing = listLocalDomains(customDataDir);
  const conflict = existing.find((e) => e.domain === domain);
  if (conflict) {
    throw new Error(`Local domain "${domain}" already exists.`);
  }
  const created: LocalDomainEntry = {
    domain,
    targetUrl: entry.targetUrl,
    https: entry.https,
    createdAt: new Date().toISOString(),
  };
  saveLocalDomains([...existing, created], customDataDir);
  return created;
}

export function removeLocalDomain(domain: string, customDataDir?: string): boolean {
  const normalized = domain.trim().toLowerCase();
  const existing = listLocalDomains(customDataDir);
  const next = existing.filter((e) => e.domain !== normalized);
  if (next.length === existing.length) return false;
  saveLocalDomains(next, customDataDir);
  return true;
}

export function getHostsFilePath(): string {
  return process.platform === 'win32'
    ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'drivers', 'etc', 'hosts')
    : '/etc/hosts';
}

export function checkHostsFileStatus(customDataDir?: string): Array<{ domain: string; inHostsFile: boolean }> {
  const domains = listLocalDomains(customDataDir);
  let hostsContent = '';
  try {
    hostsContent = fs.readFileSync(getHostsFilePath(), 'utf8');
  } catch {
    return domains.map((d) => ({ domain: d.domain, inHostsFile: false }));
  }
  return domains.map((d) => ({
    domain: d.domain,
    inHostsFile: new RegExp(`\\s${d.domain.replace(/\./g, '\\.')}(\\s|$)`, 'i').test(hostsContent),
  }));
}
