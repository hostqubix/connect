import fs from 'node:fs';
import path from 'node:path';

export const EXPECTED_PACKAGE_NAME = '@hostqubix/connect';
export const MIN_SUPPORTED_NODE_MAJOR = 24;

export interface NodeCompatibilityResult {
  ok: boolean;
  version: string;
  major: number;
  minMajor: number;
  message: string;
}

/**
 * Verifies the executing Node.js runtime meets package.json engines.node (>=24.0.0).
 */
export function checkNodeCompatibility(rawVersion: string = process.versions.node): NodeCompatibilityResult {
  const clean = rawVersion.replace(/^v/i, '').trim();
  const major = Number.parseInt(clean.split('.')[0] ?? '', 10);
  const validMajor = Number.isFinite(major) ? major : 0;
  const ok = validMajor >= MIN_SUPPORTED_NODE_MAJOR;
  return {
    ok,
    version: clean,
    major: validMajor,
    minMajor: MIN_SUPPORTED_NODE_MAJOR,
    message: ok
      ? `Node.js v${clean} meets requirement (>=${MIN_SUPPORTED_NODE_MAJOR}.0.0).`
      : `HostQubix Connect requires Node.js >=${MIN_SUPPORTED_NODE_MAJOR}.0.0 (detected v${clean}). Upgrade Node.js and retry.`,
  };
}

export interface PackageMetadata {
  name: string;
  version: string;
  packageRoot: string;
  packageJsonPath: string;
}

const STRICT_SEMVER_RE =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

let cachedMetadata: PackageMetadata | null = null;

function tryReadMatchingPackageJson(candidateRoot: string): PackageMetadata | null {
  const pkgPath = path.join(candidateRoot, 'package.json');
  if (!fs.existsSync(pkgPath)) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as {
      name?: unknown;
      version?: unknown;
    };
    if (raw.name !== EXPECTED_PACKAGE_NAME) return null;
    if (typeof raw.version !== 'string' || !STRICT_SEMVER_RE.test(raw.version.trim())) {
      throw new Error(
        `Invalid package version "${String(raw.version)}" in ${pkgPath}.`,
      );
    }
    return {
      name: raw.name,
      version: raw.version.trim(),
      packageRoot: candidateRoot,
      packageJsonPath: pkgPath,
    };
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('Invalid package version')) {
      throw err;
    }
    return null;
  }
}

function walkAncestorsForPackage(startDir: string): PackageMetadata | null {
  let current = path.resolve(startDir);
  for (let i = 0; i < 10; i++) {
    const match = tryReadMatchingPackageJson(current);
    if (match) return match;
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return null;
}

/**
 * Resolves installed @hostqubix/connect package metadata relative to the
 * executing module directory (never process.cwd()).
 *
 * Works across:
 * - Source checkout (tsx / Vitest / Next.js dev)
 * - Compiled CJS bundles (dist/cli/index.js, dist/processes/*.js)
 * - Global & local npm installations and tarball installs
 * - Next.js production builds (.next/server/**)
 * - Detached updater & native OS service contexts
 */
export function resolvePackageMetadata(startDir?: string): PackageMetadata {
  if (!startDir && cachedMetadata) {
    return cachedMetadata;
  }

  const probeDirs: string[] = [];
  if (startDir) {
    probeDirs.push(startDir);
  } else {
    if (typeof __dirname === 'string' && __dirname) {
      probeDirs.push(__dirname);
    }
    if (typeof process.argv[1] === 'string' && process.argv[1]) {
      try {
        probeDirs.push(path.dirname(fs.realpathSync(process.argv[1])));
      } catch {
        probeDirs.push(path.dirname(path.resolve(process.argv[1])));
      }
    }
  }

  for (const dir of probeDirs) {
    const found = walkAncestorsForPackage(dir);
    if (found) {
      if (!startDir) cachedMetadata = found;
      return found;
    }
  }

  throw new Error(
    `Unable to locate valid ${EXPECTED_PACKAGE_NAME} package.json relative to module path (${probeDirs.join(', ') || 'unknown'}).`,
  );
}

export function getInstalledVersion(startDir?: string): string {
  return resolvePackageMetadata(startDir).version;
}

export function getInstalledPackageRoot(startDir?: string): string {
  return resolvePackageMetadata(startDir).packageRoot;
}

export function clearVersionCacheForTest(): void {
  cachedMetadata = null;
}

/**
 * Resolves the exact compiled CLI entrypoint inside a given package root.
 */
export function resolveInstalledCliEntrypoint(packageRoot?: string): string {
  const root = packageRoot || getInstalledPackageRoot();
  return path.join(root, 'dist', 'cli', 'index.js');
}
