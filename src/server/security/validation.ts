import dns from 'node:dns/promises';
import net from 'node:net';
import path from 'node:path';
import { z } from 'zod';

export const portSchema = z.number().int().min(1).max(65535);

export const hostnameSchema = z
  .string()
  .trim()
  .min(1)
  .max(253)
  .refine(
    (value) => {
      if (value.includes('://') || value.includes('/') || value.includes(' ')) return false;
      const cleaned = value.startsWith('*.') ? value.slice(2) : value;
      return /^[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(\.[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/.test(
        cleaned,
      );
    },
    { message: 'Invalid hostname format.' },
  );

export const cidrSchema = z
  .string()
  .trim()
  .refine(
    (value) => {
      const parts = value.split('/');
      if (parts.length !== 2) return false;
      const ip = parts[0] ?? '';
      const prefixStr = parts[1] ?? '';
      if (!/^\d+$/.test(prefixStr)) return false;
      const prefix = Number(prefixStr);
      const ipVersion = net.isIP(ip);
      if (ipVersion === 4) return prefix >= 0 && prefix <= 32;
      if (ipVersion === 6) return prefix >= 0 && prefix <= 128;
      return false;
    },
    { message: 'Invalid IPv4 or IPv6 CIDR notation.' },
  );

export const safeHttpUrlSchema = z
  .string()
  .trim()
  .url()
  .refine(
    (val) => {
      try {
        const parsed = new URL(val);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
      } catch {
        return false;
      }
    },
    { message: 'Only http:// and https:// URLs are permitted.' },
  );

export const safeOriginUrlSchema = z
  .string()
  .trim()
  .min(1)
  .refine(
    (val) => {
      if (/^http_status:(200|204|301|302|400|401|403|404|500|502|503)$/.test(val)) return true;
      try {
        const parsed = new URL(val);
        return ['http:', 'https:', 'tcp:', 'ssh:', 'rdp:', 'smb:', 'unix:'].includes(
          parsed.protocol,
        );
      } catch {
        return false;
      }
    },
    { message: 'Unsupported or invalid origin service URL.' },
  );

export const commandArgSchema = z
  .string()
  .refine((arg) => !arg.includes('\0'), { message: 'Argument cannot contain null bytes.' });

export const commandBinarySchema = z
  .string()
  .trim()
  .min(1)
  .max(512)
  .refine(
    (bin) => !/[;&|`$<>()\r\n\0]/.test(bin),
    { message: 'Executable name/path contains disallowed shell metacharacters.' },
  );

export function validateProjectPath(inputPath: string): string {
  if (!inputPath || inputPath.includes('\0')) {
    throw new Error('Project directory path is empty or contains invalid characters.');
  }
  const resolved = path.resolve(inputPath);
  if (!path.isAbsolute(resolved)) {
    throw new Error('Project directory must resolve to an absolute path.');
  }
  return resolved;
}

/**
 * Classifies IP addresses for SSRF defenses.
 */
export function isCloudMetadataIp(ip: string): boolean {
  const normalized = ip.toLowerCase().trim();
  if (normalized === '169.254.169.254' || normalized === '169.254.170.2') return true;
  if (normalized === '100.100.100.200') return true;
  if (normalized === 'fd00:ec2::254') return true;
  if (normalized.startsWith('169.254.')) return true;
  if (normalized.startsWith('::ffff:169.254.')) return true;
  return false;
}

export function isLoopbackIp(ip: string): boolean {
  const normalized = ip.toLowerCase().trim();
  if (normalized === '127.0.0.1' || normalized === '::1' || normalized === '0.0.0.0') return true;
  if (normalized.startsWith('127.')) return true;
  if (normalized.startsWith('::ffff:127.')) return true;
  return false;
}

export function isPrivateIp(ip: string): boolean {
  const normalized = ip.toLowerCase().trim();
  if (isLoopbackIp(normalized)) return true;
  const v4 = normalized.startsWith('::ffff:') ? normalized.slice(7) : normalized;
  if (net.isIPv4(v4)) {
    const octets = v4.split('.').map(Number);
    const a = octets[0] ?? 0;
    const b = octets[1] ?? 0;
    if (a === 10) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 169 && b === 254) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (net.isIPv6(normalized)) {
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true;
    if (normalized.startsWith('fe80:')) return true;
  }
  return false;
}

export interface SsrfValidationOptions {
  allowLoopback?: boolean;
  allowPrivate?: boolean;
  allowExternal?: boolean;
  resolveDns?: boolean;
}

export async function validateOutboundUrl(
  rawUrl: string,
  options: SsrfValidationOptions = {},
): Promise<{ url: URL; resolvedIps: string[] }> {
  const {
    allowLoopback = true,
    allowPrivate = false,
    allowExternal = false,
    resolveDns = true,
  } = options;

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Invalid URL format.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Disallowed protocol "${parsed.protocol}". Only http and https are allowed.`);
  }

  const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (
    host === 'metadata.google.internal' ||
    host === 'metadata.goog' ||
    host === 'instance-data'
  ) {
    throw new Error('Access to cloud metadata endpoints is blocked.');
  }

  const ips: string[] = [];
  if (net.isIP(host) !== 0) {
    ips.push(host);
  } else if (host === 'localhost') {
    ips.push('127.0.0.1');
  } else if (resolveDns) {
    try {
      const records = await dns.lookup(host, { all: true });
      for (const rec of records) {
        ips.push(rec.address);
      }
    } catch {
      throw new Error(`DNS resolution failed for host "${host}".`);
    }
  }

  for (const ip of ips) {
    if (isCloudMetadataIp(ip)) {
      throw new Error(`Blocked cloud metadata IP address (${ip}).`);
    }
    const loopback = isLoopbackIp(ip);
    const priv = isPrivateIp(ip);
    if (loopback && !allowLoopback) {
      throw new Error(`Loopback target (${ip}) is not allowed for this operation.`);
    }
    if (!loopback && priv && !allowPrivate) {
      throw new Error(`Private network target (${ip}) requires explicit authorization.`);
    }
    if (!loopback && !priv && !allowExternal) {
      throw new Error(`External target (${ip}) requires explicit authorization.`);
    }
  }

  return { url: parsed, resolvedIps: ips };
}

/**
 * Validates that an incoming HTTP proxy request target is origin-form only
 * (starts with single "/", no protocol, no authority override, no backslash/CRLF/NUL).
 */
export function validateOriginRequestTarget(rawUrl: string | undefined | null): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  if (!rawUrl.startsWith('/') || rawUrl.startsWith('//')) return null;
  if (rawUrl.includes('\\') || /[\r\n\0]/.test(rawUrl)) return null;
  return rawUrl;
}

function parseHostHeaderHostname(hostHeader: string): string | null {
  const trimmed = hostHeader.trim();
  if (!trimmed || /[\s\\/@]/.test(trimmed)) return null;
  try {
    // URL parser correctly handles IPv6 brackets like [::1]:3080 as well as host:port
    const parsed = new URL(`http://${trimmed}`);
    return parsed.hostname.toLowerCase();
  } catch {
    return null;
  }
}

export function isAllowedLocalHostHeader(hostHeader: string | null | undefined, extraHosts?: string[]): boolean {
  if (!hostHeader) return false;
  const host = parseHostHeaderHostname(hostHeader);
  if (!host) return false;
  if (host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1') {
    return true;
  }
  if (extraHosts?.some((h) => h.trim().toLowerCase() === host)) return true;
  return false;
}

export function isSafeRedirectOrigin(
  originHeader: string | null | undefined,
  expectedHostHeader: string | null | undefined,
  extraHosts?: string[],
): boolean {
  if (!originHeader) return true; // non-browser clients often omit Origin
  try {
    const originUrl = new URL(originHeader);
    if (originUrl.protocol !== 'http:' && originUrl.protocol !== 'https:') return false;
    if (expectedHostHeader && originUrl.host.toLowerCase() === expectedHostHeader.trim().toLowerCase()) {
      return true;
    }
    const originHost = originUrl.hostname.toLowerCase();
    if (originHost === 'localhost' || originHost === '127.0.0.1' || originHost === '[::1]' || originHost === '::1') {
      return true;
    }
    if (extraHosts?.some((h) => h.trim().toLowerCase() === originHost)) return true;
    return false;
  } catch {
    return false;
  }
}

export function escapeSqlLikePattern(input: string): string {
  return input.replace(/[%_\\]/g, '\\$&');
}

export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(25),
});
