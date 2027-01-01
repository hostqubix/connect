import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { discoverGitRepository, fetchRemoteTags } from '@/server/github/manager';
import { getAppPaths, ensureAppDirectories } from '@/server/storage/paths';
import {
  calculateNextVersion,
  reconcileVersions,
  type BumpType,
  type ReleaseChannel,
} from './versioning';

export const releaseConfigSchema = z.object({
  repository: z.object({
    owner: z.string().min(1),
    name: z.string().min(1),
    remote: z.string().min(1).default('origin'),
    defaultBranch: z.string().min(1).default('main'),
  }),
  versioning: z.object({
    strategy: z.literal('decimal-rollover').default('decimal-rollover'),
    maxMinor: z.number().int().min(1).max(99).default(9),
    maxPatch: z.number().int().min(1).max(99).default(9),
    tagPrefix: z.string().default('v'),
  }),
  release: z.object({
    defaultChannel: z.enum(['stable', 'alpha', 'beta', 'rc']).default('stable'),
    requireCleanWorkingTree: z.boolean().default(true),
    requirePassingTests: z.boolean().default(true),
    requireProductionBuild: z.boolean().default(true),
    requireDocumentationBuild: z.boolean().default(true),
    requireDocumentationValidation: z.boolean().default(true),
    requireConfirmation: z.boolean().default(true),
  }),
  github: z.object({
    enabled: z.boolean().default(true),
    createRelease: z.boolean().default(true),
  }),
  npm: z.object({
    enabled: z.boolean().default(true),
    packageName: z.string().min(1).default('@hostqubix/connect'),
    publishThroughCI: z.boolean().default(true),
  }),
  documentation: z.object({
    enabled: z.boolean().default(true),
    engine: z.literal('vitepress').default('vitepress'),
    sourceDirectory: z.string().default('docs'),
    outputDirectory: z.string().default('docs/.vitepress/dist'),
    base: z.string().default('/connect/'),
    siteUrl: z.string().url().default('https://hostqubix.github.io/connect/'),
    hosting: z.literal('github-pages').default('github-pages'),
    deployThroughCI: z.boolean().default(true),
    deployOnStableRelease: z.boolean().default(true),
    generateCommandReference: z.boolean().default(true),
    generateConfigurationReference: z.boolean().default(true),
    generateApiReference: z.boolean().default(true),
    validateScreenshots: z.boolean().default(true),
    versionedDocumentation: z.boolean().default(true),
    localSearch: z.boolean().default(true),
  }),
});

export type ReleaseConfig = z.infer<typeof releaseConfigSchema>;

export type ReleaseStateName =
  | 'INITIALIZED'
  | 'PREFLIGHT_COMPLETE'
  | 'VERSION_CALCULATED'
  | 'VERSION_UPDATED'
  | 'DOCS_GENERATED'
  | 'DOCS_VALIDATED'
  | 'VALIDATION_COMPLETE'
  | 'COMMITTED'
  | 'TAGGED'
  | 'PUSHED'
  | 'GITHUB_RELEASE_CREATED'
  | 'NPM_PUBLICATION_PENDING'
  | 'NPM_PUBLISHED'
  | 'DOCS_DEPLOYMENT_PENDING'
  | 'DOCS_DEPLOYED'
  | 'VERIFIED'
  | 'COMPLETED'
  | 'FAILED';

export interface ReleaseState {
  phase: ReleaseStateName;
  previousVersion: string;
  targetVersion: string;
  tag: string;
  channel: ReleaseChannel;
  distTag: 'latest' | 'alpha' | 'beta' | 'rc';
  destinations: {
    github: 'pending' | 'success' | 'failed' | 'skipped';
    npm: 'pending' | 'success' | 'failed' | 'skipped';
    docs: 'pending' | 'success' | 'failed' | 'skipped';
  };
  startedAt: string;
  updatedAt: string;
  error: string | null;
}

export interface ReleasePlan {
  currentVersion: string;
  nextVersion: string;
  channel: ReleaseChannel;
  distTag: 'latest' | 'alpha' | 'beta' | 'rc';
  tag: string;
  commitMessage: string;
  releaseTitle: string;
  affectedFiles: string[];
  changelogPreview: string;
  destinations: {
    github: string;
    npm: string;
    documentation: string;
  };
  qualityGates: Array<{ gate: string; status: 'PASS' | 'WARNING' | 'ERROR' | 'PENDING'; detail: string }>;
  blockers: string[];
}

export function loadReleaseConfig(repoRoot: string = process.cwd()): ReleaseConfig {
  const cfgPath = path.join(repoRoot, 'connect.release.json');
  if (!fs.existsSync(cfgPath)) {
    throw new Error(`Missing release configuration file: ${cfgPath}`);
  }
  const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  return releaseConfigSchema.parse(raw);
}

export function getReleaseStatePath(customDataDir?: string): string {
  return path.join(getAppPaths(customDataDir).runtimeDir, 'release-state.json');
}

export function readReleaseState(customDataDir?: string): ReleaseState | null {
  const p = getReleaseStatePath(customDataDir);
  if (!fs.existsSync(p)) return null;
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8')) as ReleaseState;
  } catch {
    return null;
  }
}

export function writeReleaseState(state: ReleaseState, customDataDir?: string): void {
  const paths = ensureAppDirectories(customDataDir);
  const p = path.join(paths.runtimeDir, 'release-state.json');
  fs.writeFileSync(p, JSON.stringify(state, null, 2), { mode: 0o600 });
}

export function generateChangelogFromGit(repoRoot: string, version: string, sinceTag?: string | null): string {
  const range = sinceTag ? `${sinceTag}..HEAD` : '-n 30';
  const args = sinceTag ? ['log', range, '--pretty=format:%s (%h)'] : ['log', '-n', '30', '--pretty=format:%s (%h)'];
  const res = spawnSync('git', args, { cwd: repoRoot, encoding: 'utf8', timeout: 8000 });
  const lines = res.status === 0 && res.stdout ? res.stdout.trim().split(/\r?\n/).filter(Boolean) : [];

  const buckets: Record<string, string[]> = {
    Added: [],
    Changed: [],
    Fixed: [],
    Performance: [],
    Security: [],
    Deprecated: [],
    Removed: [],
    'Breaking Changes': [],
    Documentation: [],
  };

  for (const line of lines) {
    const lower = line.toLowerCase();
    if (lower.includes('breaking') || /^[a-z]+!:/.test(lower)) buckets['Breaking Changes']!.push(line);
    else if (lower.startsWith('feat')) buckets.Added!.push(line);
    else if (lower.startsWith('fix')) buckets.Fixed!.push(line);
    else if (lower.startsWith('perf')) buckets.Performance!.push(line);
    else if (lower.startsWith('sec')) buckets.Security!.push(line);
    else if (lower.startsWith('docs')) buckets.Documentation!.push(line);
    else if (lower.startsWith('deprecat')) buckets.Deprecated!.push(line);
    else if (lower.startsWith('remove') || lower.startsWith('revert')) buckets.Removed!.push(line);
    else buckets.Changed!.push(line);
  }

  const sections: string[] = [`## ${version} (${new Date().toISOString().slice(0, 10)})`];
  for (const [category, items] of Object.entries(buckets)) {
    if (items.length === 0) continue;
    sections.push('', `### ${category}`);
    for (const item of items) {
      sections.push(`- ${item}`);
    }
  }
  return sections.join('\n');
}

export function getCanonicalPackageVersion(repoRoot: string = process.cwd()): string {
  const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8')) as { version: string };
  return pkg.version;
}

export function checkVersionConsistency(repoRoot: string = process.cwd()) {
  const canonical = getCanonicalPackageVersion(repoRoot);
  const sources: Array<{ source: string; version: string | null; note?: string }> = [
    { source: 'package.json', version: canonical },
  ];

  const lockPath = path.join(repoRoot, 'package-lock.json');
  if (fs.existsSync(lockPath)) {
    try {
      const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8')) as {
        version?: string;
        packages?: Record<string, { version?: string }>;
      };
      sources.push({ source: 'package-lock.json#version', version: lock.version ?? null });
      sources.push({ source: 'package-lock.json#packages[""]', version: lock.packages?.['']?.version ?? null });
    } catch {
      sources.push({ source: 'package-lock.json', version: null, note: 'Unreadable JSON' });
    }
  }

  const constPath = path.join(repoRoot, 'src', 'config', 'constants.ts');
  if (fs.existsSync(constPath)) {
    const content = fs.readFileSync(constPath, 'utf8');
    const hardcodedMatch = content.match(/APP_VERSION\s*=\s*['"]([^'"]+)['"]/);
    if (hardcodedMatch) {
      sources.push({
        source: 'src/config/constants.ts',
        version: hardcodedMatch[1] ?? null,
        note: 'Hardcoded APP_VERSION detected (must use getInstalledVersion())',
      });
    } else if (/getInstalledVersion\s*\(/.test(content)) {
      sources.push({ source: 'src/config/constants.ts', version: canonical, note: 'Dynamic getInstalledVersion()' });
    }
  }

  const docsVerPath = path.join(repoRoot, 'docs', '.vitepress', 'generated', 'versions.json');
  if (fs.existsSync(docsVerPath)) {
    try {
      const v = JSON.parse(fs.readFileSync(docsVerPath, 'utf8')) as { current?: string };
      sources.push({ source: 'docs/.vitepress/generated/versions.json', version: v.current ?? null });
    } catch {
      sources.push({ source: 'docs/.vitepress/generated/versions.json', version: null, note: 'Unreadable JSON' });
    }
  }

  const info = discoverGitRepository(repoRoot);
  if (info.localTags.length > 0) {
    sources.push({ source: 'latest-local-tag', version: info.localTags[0] ?? null });
  }

  return reconcileVersions(canonical, sources);
}

export function checkDependencySecurity(repoRoot: string = process.cwd()): {
  ok: boolean;
  high: number;
  critical: number;
  moderate: number;
  low: number;
  total: number;
  error?: string;
} {
  try {
    const res = spawnSync('npm', ['audit', '--omit=dev', '--json'], {
      cwd: repoRoot,
      encoding: 'utf8',
      timeout: 30_000,
    });
    const parsed = JSON.parse(res.stdout || '{}') as {
      metadata?: { vulnerabilities?: { low?: number; moderate?: number; high?: number; critical?: number; total?: number } };
    };
    const v = parsed.metadata?.vulnerabilities;
    if (!v) {
      return { ok: false, high: 0, critical: 0, moderate: 0, low: 0, total: 0, error: 'Unable to parse npm audit output (network or registry unavailable).' };
    }
    const low = v.low ?? 0;
    const moderate = v.moderate ?? 0;
    const high = v.high ?? 0;
    const critical = v.critical ?? 0;
    const total = v.total ?? low + moderate + high + critical;
    return {
      ok: high === 0 && critical === 0,
      high,
      critical,
      moderate,
      low,
      total,
    };
  } catch (err) {
    return { ok: false, high: 0, critical: 0, moderate: 0, low: 0, total: 0, error: (err as Error).message };
  }
}

export function buildReleasePlan(options: {
  repoRoot?: string;
  channel?: ReleaseChannel;
  bump?: BumpType;
  explicitVersion?: string;
  skipAudit?: boolean;
} = {}): ReleasePlan {
  const repoRoot = options.repoRoot || process.cwd();
  const cfg = loadReleaseConfig(repoRoot);
  const git = discoverGitRepository(repoRoot);
  const currentVersion = getCanonicalPackageVersion(repoRoot);

  const calc = calculateNextVersion({
    currentVersion,
    channel: options.channel ?? cfg.release.defaultChannel,
    bump: options.bump,
    explicitVersion: options.explicitVersion,
    maxMinor: cfg.versioning.maxMinor,
    maxPatch: cfg.versioning.maxPatch,
  });

  const remoteTags = git.isGitRepo ? fetchRemoteTags(repoRoot) : [];
  const tagExists = git.localTags.includes(calc.tag) || remoteTags.includes(calc.tag);
  const blockers: string[] = [];

  if (!git.isGitRepo) blockers.push('Not inside a Git repository.');
  if (cfg.release.requireCleanWorkingTree && !git.clean) {
    blockers.push(`Working tree is dirty (${git.staged.length + git.unstaged.length + git.untracked.length} file(s)).`);
  }
  if (tagExists) blockers.push(`Git tag "${calc.tag}" already exists.`);
  if (!fs.existsSync(path.join(repoRoot, 'LICENSE'))) {
    blockers.push('No LICENSE file exists in the repository (required before public release).');
  }

  const secAudit = options.skipAudit ? null : checkDependencySecurity(repoRoot);
  if (secAudit && !secAudit.error && !secAudit.ok) {
    blockers.push(
      `Unresolved runtime dependency vulnerabilities: ${secAudit.critical} critical, ${secAudit.high} high.`,
    );
  }

  const qualityGates: ReleasePlan['qualityGates'] = [
    {
      gate: 'repository-identity',
      status: git.isOfficialHostQubixConnect ? 'PASS' : 'WARNING',
      detail: git.isOfficialHostQubixConnect
        ? 'hostqubix/connect verified'
        : `Detected ${git.owner ?? 'unknown'}/${git.repo ?? 'unknown'}`,
    },
    {
      gate: 'working-tree',
      status: git.clean ? 'PASS' : cfg.release.requireCleanWorkingTree ? 'ERROR' : 'WARNING',
      detail: git.clean ? 'Clean' : 'Uncommitted changes detected',
    },
    {
      gate: 'tag-uniqueness',
      status: tagExists ? 'ERROR' : 'PASS',
      detail: tagExists ? `Tag ${calc.tag} already exists` : `Tag ${calc.tag} is available`,
    },
    {
      gate: 'dependency-security',
      status: !secAudit
        ? 'PENDING'
        : secAudit.error
          ? 'WARNING'
          : secAudit.ok
            ? 'PASS'
            : 'ERROR',
      detail: !secAudit
        ? 'Skipped'
        : secAudit.error
          ? secAudit.error
          : `runtime audit: ${secAudit.critical} critical, ${secAudit.high} high, ${secAudit.moderate} moderate, ${secAudit.low} low`,
    },
    {
      gate: 'documentation-config',
      status: fs.existsSync(path.join(repoRoot, 'docs', '.vitepress', 'config.mts')) ? 'PASS' : 'ERROR',
      detail: 'VitePress configuration check',
    },
    {
      gate: 'github-cli',
      status: git.ghCliInstalled ? (git.ghAuthenticated ? 'PASS' : 'WARNING') : 'WARNING',
      detail: git.ghCliInstalled
        ? git.ghAuthenticated
          ? `Authenticated as ${git.ghUser}`
          : 'gh installed but not authenticated'
        : 'gh CLI not installed',
    },
    {
      gate: 'license-file',
      status: fs.existsSync(path.join(repoRoot, 'LICENSE')) ? 'PASS' : 'WARNING',
      detail: fs.existsSync(path.join(repoRoot, 'LICENSE'))
        ? 'LICENSE file present'
        : 'No LICENSE file present; owner approval required',
    },
  ];

  const latestTag = git.localTags[0] ?? null;
  const changelogPreview = generateChangelogFromGit(repoRoot, calc.nextVersion, latestTag);

  return {
    currentVersion,
    nextVersion: calc.nextVersion,
    channel: calc.channel,
    distTag: calc.distTag,
    tag: calc.tag,
    commitMessage: `chore(release): ${calc.tag}`,
    releaseTitle: `HostQubix Connect ${calc.tag}`,
    affectedFiles: [
      'package.json',
      'package-lock.json',
      'src/config/constants.ts',
      'CHANGELOG.md',
      'docs/.vitepress/generated/versions.json',
      'docs/releases/changelog/index.md',
    ],
    changelogPreview,
    destinations: {
      github: `https://github.com/${cfg.repository.owner}/${cfg.repository.name}/releases/tag/${calc.tag}`,
      npm: `${cfg.npm.packageName}@${calc.nextVersion} (dist-tag: ${calc.distTag}, CI trusted publishing)`,
      documentation: cfg.documentation.siteUrl,
    },
    qualityGates,
    blockers,
  };
}

export function checkNpmVersionExists(packageName: string, version: string): boolean {
  const res = spawnSync('npm', ['view', `${packageName}@${version}`, 'version'], {
    encoding: 'utf8',
    timeout: 10_000,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  return res.status === 0 && (res.stdout || '').trim() === version;
}

export function runCommandChecked(cmd: string, args: string[], cwd: string, timeoutMs = 240_000): void {
  const res = spawnSync(cmd, args, {
    cwd,
    encoding: 'utf8',
    timeout: timeoutMs,
    stdio: 'inherit',
  });
  if (res.error) throw res.error;
  if (res.status !== 0) {
    throw new Error(`Command failed (${res.status}): ${cmd} ${args.join(' ')}`);
  }
}

export function executeRelease(options: {
  repoRoot?: string;
  channel?: ReleaseChannel;
  bump?: BumpType;
  explicitVersion?: string;
  noPush?: boolean;
} = {}): ReleaseState {
  const repoRoot = options.repoRoot || process.cwd();
  const cfg = loadReleaseConfig(repoRoot);
  const plan = buildReleasePlan(options);

  if (plan.blockers.length > 0) {
    throw new Error(`Release blocked:\n- ${plan.blockers.join('\n- ')}`);
  }

  if (checkNpmVersionExists(cfg.npm.packageName, plan.nextVersion)) {
    throw new Error(`npm version ${cfg.npm.packageName}@${plan.nextVersion} already exists on the registry.`);
  }

  const now = new Date().toISOString();
  const state: ReleaseState = {
    phase: 'PREFLIGHT_COMPLETE',
    previousVersion: plan.currentVersion,
    targetVersion: plan.nextVersion,
    tag: plan.tag,
    channel: plan.channel,
    distTag: plan.distTag,
    destinations: {
      github: 'pending',
      npm: 'pending',
      docs: 'pending',
    },
    startedAt: now,
    updatedAt: now,
    error: null,
  };
  writeReleaseState(state);

  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';

  try {
    // 1. Update package.json & package-lock.json
    const pkgPath = path.join(repoRoot, 'package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as Record<string, unknown>;
    pkg.version = plan.nextVersion;
    fs.writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`);

    const lockPath = path.join(repoRoot, 'package-lock.json');
    if (fs.existsSync(lockPath)) {
      const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8')) as {
        version?: string;
        packages?: Record<string, { version?: string }>;
      };
      lock.version = plan.nextVersion;
      if (lock.packages?.['']) lock.packages[''].version = plan.nextVersion;
      fs.writeFileSync(lockPath, `${JSON.stringify(lock, null, 2)}\n`);
    }

    // 2. Update CHANGELOG.md
    const changelogPath = path.join(repoRoot, 'CHANGELOG.md');
    if (fs.existsSync(changelogPath)) {
      const existing = fs.readFileSync(changelogPath, 'utf8');
      const updated = existing.startsWith('# Changelog')
        ? existing.replace(/^# Changelog\r?\n+/, `# Changelog\n\n${plan.changelogPreview}\n\n`)
        : `# Changelog\n\n${plan.changelogPreview}\n\n${existing}`;
      fs.writeFileSync(changelogPath, updated);
    }

    state.phase = 'VERSION_UPDATED';
    state.updatedAt = new Date().toISOString();
    writeReleaseState(state);

    // 3. Build production app + CLI FIRST so newly compiled dist/cli/index.js reads the bumped version
    runCommandChecked(npmCmd, ['run', 'typecheck'], repoRoot);
    runCommandChecked(npmCmd, ['run', 'lint'], repoRoot);
    runCommandChecked(npmCmd, ['test'], repoRoot);
    runCommandChecked(npmCmd, ['run', 'build'], repoRoot);

    // 4. Regenerate, validate, and build docs
    const cliEntry = path.join(repoRoot, 'dist', 'cli', 'index.js');
    runCommandChecked(process.execPath, [cliEntry, 'docs', 'generate', '--all'], repoRoot);
    runCommandChecked(process.execPath, [cliEntry, 'docs', 'validate', '--strict'], repoRoot);
    runCommandChecked(process.execPath, [cliEntry, 'docs', 'build', '--strict'], repoRoot);

    state.phase = 'DOCS_VALIDATED';
    state.updatedAt = new Date().toISOString();
    writeReleaseState(state);

    // 5. Verify exact compiled CLI version and isolated tarball install (with spaces in path)
    const compiledVer = spawnSync(process.execPath, [cliEntry, '--version'], {
      cwd: repoRoot,
      encoding: 'utf8',
      timeout: 15_000,
    });
    if ((compiledVer.stdout || '').trim() !== plan.nextVersion) {
      throw new Error(
        `Compiled CLI version mismatch: expected ${plan.nextVersion}, got ${(compiledVer.stdout || '').trim()}`,
      );
    }

    const tmpCheck = fs.mkdtempSync(path.join(os.tmpdir(), 'connect release verify '));
    try {
      runCommandChecked(npmCmd, ['pack', '--pack-destination', tmpCheck], repoRoot);
      const tgzName = `hostqubix-connect-${plan.nextVersion}.tgz`;
      const tgzPath = path.join(tmpCheck, tgzName);
      if (!fs.existsSync(tgzPath)) {
        throw new Error(`Expected packed tarball not found at ${tgzPath}`);
      }
      runCommandChecked(npmCmd, ['init', '-y'], tmpCheck);
      runCommandChecked(npmCmd, ['install', '--no-audit', '--no-fund', tgzPath], tmpCheck);
      const installedCli = path.join(tmpCheck, 'node_modules', '@hostqubix', 'connect', 'dist', 'cli', 'index.js');
      const tarVer = spawnSync(process.execPath, [installedCli, '--version'], {
        cwd: tmpCheck,
        encoding: 'utf8',
        timeout: 15_000,
      });
      if (tarVer.status !== 0 || (tarVer.stdout || '').trim() !== plan.nextVersion) {
        throw new Error(
          `Tarball CLI version mismatch: expected ${plan.nextVersion}, got ${(tarVer.stdout || '').trim()}`,
        );
      }
    } finally {
      fs.rmSync(tmpCheck, { recursive: true, force: true });
    }

    state.phase = 'VALIDATION_COMPLETE';
    state.updatedAt = new Date().toISOString();
    writeReleaseState(state);

    // 6. Commit & annotated tag
    runCommandChecked('git', ['add', 'package.json', 'package-lock.json', 'CHANGELOG.md', 'docs/'], repoRoot);
    runCommandChecked('git', ['commit', '-m', plan.commitMessage], repoRoot);
    state.phase = 'COMMITTED';
    writeReleaseState(state);

    runCommandChecked('git', ['tag', '-a', plan.tag, '-m', plan.releaseTitle], repoRoot);
    state.phase = 'TAGGED';
    writeReleaseState(state);

    // 7. Push commit & tag (triggers GitHub Actions OIDC npm publish & GitHub Pages)
    if (!options.noPush) {
      runCommandChecked('git', ['push', cfg.repository.remote, cfg.repository.defaultBranch], repoRoot);
      runCommandChecked('git', ['push', cfg.repository.remote, plan.tag], repoRoot);
      state.phase = 'NPM_PUBLICATION_PENDING';
      state.updatedAt = new Date().toISOString();
      writeReleaseState(state);
    }

    return state;
  } catch (err) {
    state.phase = 'FAILED';
    state.error = (err as Error).message;
    state.updatedAt = new Date().toISOString();
    writeReleaseState(state);
    throw err;
  }
}

export function runReleaseDoctor(repoRoot: string = process.cwd()): Array<{
  check: string;
  status: 'PASS' | 'WARNING' | 'ERROR' | 'SKIPPED';
  message: string;
}> {
  const cfg = loadReleaseConfig(repoRoot);
  const git = discoverGitRepository(repoRoot);
  const consistency = checkVersionConsistency(repoRoot);
  const state = readReleaseState();

  return [
    {
      check: 'release-config',
      status: 'PASS',
      message: `Loaded connect.release.json (strategy: ${cfg.versioning.strategy}, maxMinor: ${cfg.versioning.maxMinor}, maxPatch: ${cfg.versioning.maxPatch})`,
    },
    {
      check: 'version-consistency',
      status: consistency.consistent ? 'PASS' : 'WARNING',
      message: consistency.consistent
        ? `All version sources match ${consistency.canonicalVersion}.`
        : `Mismatches found: ${consistency.mismatches.map((m) => `${m.source}=${m.version}`).join(', ')}`,
    },
    {
      check: 'working-tree',
      status: git.clean ? 'PASS' : 'WARNING',
      message: git.clean ? 'Clean working tree.' : 'Working tree has uncommitted changes.',
    },
    {
      check: 'license-file',
      status: fs.existsSync(path.join(repoRoot, 'LICENSE')) ? 'PASS' : 'WARNING',
      message: fs.existsSync(path.join(repoRoot, 'LICENSE'))
        ? 'LICENSE file present.'
        : 'LICENSE file missing — owner approval required before public npm/GitHub release.',
    },
    {
      check: 'previous-release-state',
      status: state?.phase === 'FAILED' ? 'ERROR' : 'PASS',
      message: state ? `Last release state: ${state.phase} (${state.targetVersion})` : 'No incomplete release state.',
    },
  ];
}
