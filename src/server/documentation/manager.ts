import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { APP_VERSION } from '@/config/constants';
import { discoverGitRepository } from '@/server/github/manager';
import { commandExists } from '@/server/platforms';
import { ensureAppDirectories, getAppPaths } from '@/server/storage/paths';
import { buildDocsUrl, getDocsConfig, isSourceCheckoutWithDocs } from './config';
import { generateDocumentationArtifacts } from './generator';
import { validateDocumentation } from './validator';

function countFiles(dir: string, exts: string[]): number {
  if (!fs.existsSync(dir)) return 0;
  let count = 0;
  const walk = (d: string) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === '.vitepress' || entry.name === 'internal') continue;
      const full = path.join(d, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && exts.includes(path.extname(entry.name).toLowerCase())) count++;
    }
  };
  walk(dir);
  return count;
}

export function getDocsStatus(repoRoot: string = process.cwd()) {
  const cfg = getDocsConfig(repoRoot);
  const docsDir = path.join(repoRoot, cfg.sourceDirectory);
  const distDir = path.join(repoRoot, cfg.outputDirectory);
  const screenshotsDir = path.join(docsDir, 'public', 'screenshots');
  const buildManifestPath = path.join(distDir, 'build-manifest.json');
  const buildExists = fs.existsSync(path.join(distDir, 'index.html'));
  let lastBuild: string | null = null;
  if (fs.existsSync(buildManifestPath)) {
    try {
      const m = JSON.parse(fs.readFileSync(buildManifestPath, 'utf8')) as { builtAt?: string };
      lastBuild = m.builtAt ?? null;
    } catch {
      lastBuild = null;
    }
  }

  return {
    sourceDirectory: docsDir,
    outputDirectory: distDir,
    engine: cfg.engine,
    appVersion: APP_VERSION,
    docsVersion: APP_VERSION,
    siteUrl: cfg.siteUrl,
    base: cfg.base,
    isSourceCheckout: isSourceCheckoutWithDocs(repoRoot),
    markdownPages: countFiles(docsDir, ['.md']),
    htmlPages: buildExists ? countFiles(distDir, ['.html']) : 0,
    screenshots: countFiles(screenshotsDir, ['.png', '.jpg', '.jpeg', '.webp']),
    buildStatus: buildExists ? 'BUILT' : 'NOT_BUILT',
    lastSuccessfulBuild: lastBuild,
    validation: isSourceCheckoutWithDocs(repoRoot) ? validateDocumentation(repoRoot) : null,
  };
}

export function buildDocsSite(repoRoot: string = process.cwd(), options: { clean?: boolean; strict?: boolean } = {}) {
  if (!isSourceCheckoutWithDocs(repoRoot)) {
    return { ok: false, message: 'Documentation build requires an authorized HostQubix Connect source checkout.' };
  }

  const cfg = getDocsConfig(repoRoot);
  const distDir = path.join(repoRoot, cfg.outputDirectory);
  if (options.clean && fs.existsSync(distDir)) {
    fs.rmSync(distDir, { recursive: true, force: true });
  }

  generateDocumentationArtifacts(repoRoot, { all: true });
  const validation = validateDocumentation(repoRoot);
  if (!validation.ok && options.strict) {
    return {
      ok: false,
      message: `Documentation validation failed with ${validation.issues.length} issue(s).`,
      validation,
    };
  }

  const vitepressBin = path.join(
    repoRoot,
    'node_modules',
    '.bin',
    process.platform === 'win32' ? 'vitepress.cmd' : 'vitepress',
  );
  if (!fs.existsSync(vitepressBin)) {
    return { ok: false, message: 'VitePress is not installed. Run `npm install` in the repository root.' };
  }

  const res = spawnSync(vitepressBin, ['build', cfg.sourceDirectory], {
    cwd: repoRoot,
    encoding: 'utf8',
    timeout: 180_000,
    env: { ...process.env, CONNECT_DOCS_BASE: cfg.base },
  });

  if (res.status !== 0) {
    return {
      ok: false,
      message: `VitePress build failed: ${(res.stderr || res.stdout || '').trim().slice(-1500)}`,
    };
  }

  const indexExists = fs.existsSync(path.join(distDir, 'index.html'));
  if (!indexExists) {
    return { ok: false, message: `Build completed but ${path.join(distDir, 'index.html')} was not generated.` };
  }

  const manifest = {
    version: APP_VERSION,
    base: cfg.base,
    siteUrl: cfg.siteUrl,
    builtAt: new Date().toISOString(),
    htmlPages: countFiles(distDir, ['.html']),
  };
  fs.writeFileSync(path.join(distDir, 'build-manifest.json'), JSON.stringify(manifest, null, 2));

  return {
    ok: true,
    outputDirectory: distDir,
    htmlPages: manifest.htmlPages,
    message: `Built ${manifest.htmlPages} static HTML documentation page(s) to ${distDir}`,
    validation,
  };
}

export function cleanDocsArtifacts(repoRoot: string = process.cwd()): { removed: string[] } {
  const cfg = getDocsConfig(repoRoot);
  const targets = [
    path.join(repoRoot, cfg.outputDirectory),
    path.join(repoRoot, cfg.sourceDirectory, '.vitepress', 'cache'),
  ];
  const removed: string[] = [];
  for (const t of targets) {
    if (fs.existsSync(t)) {
      fs.rmSync(t, { recursive: true, force: true });
      removed.push(t);
    }
  }
  return { removed };
}

export function serveDocsDev(repoRoot: string = process.cwd(), port = 4173) {
  const cfg = getDocsConfig(repoRoot);
  const vitepressBin = path.join(
    repoRoot,
    'node_modules',
    '.bin',
    process.platform === 'win32' ? 'vitepress.cmd' : 'vitepress',
  );
  const child = spawn(vitepressBin, ['dev', cfg.sourceDirectory, '--host', '127.0.0.1', '--port', String(port)], {
    cwd: repoRoot,
    stdio: 'inherit',
    shell: false,
  });
  return child;
}

export function previewDocsStatic(repoRoot: string = process.cwd(), port = 4174) {
  const cfg = getDocsConfig(repoRoot);
  const vitepressBin = path.join(
    repoRoot,
    'node_modules',
    '.bin',
    process.platform === 'win32' ? 'vitepress.cmd' : 'vitepress',
  );
  const child = spawn(
    vitepressBin,
    ['preview', cfg.sourceDirectory, '--host', '127.0.0.1', '--port', String(port)],
    { cwd: repoRoot, stdio: 'inherit', shell: false },
  );
  return child;
}

export function exportDocsArchive(repoRoot: string = process.cwd(), outputDir?: string) {
  const cfg = getDocsConfig(repoRoot);
  const distDir = path.join(repoRoot, cfg.outputDirectory);
  if (!fs.existsSync(path.join(distDir, 'index.html'))) {
    throw new Error('Documentation HTML build not found. Run `connect docs build` first.');
  }
  const destDir = outputDir ? path.resolve(outputDir) : ensureAppDirectories().exportsDir;
  fs.mkdirSync(destDir, { recursive: true });
  const archiveName = `connect-docs-v${APP_VERSION}.tar.gz`;
  const archivePath = path.join(destDir, archiveName);

  const tarRes = spawnSync('tar', ['-czf', archivePath, '-C', distDir, '.'], {
    encoding: 'utf8',
    timeout: 60_000,
  });
  if (tarRes.status !== 0) {
    throw new Error(`Archive export failed: ${(tarRes.stderr || tarRes.stdout || '').trim()}`);
  }
  const sha256 = crypto.createHash('sha256').update(fs.readFileSync(archivePath)).digest('hex');
  fs.writeFileSync(`${archivePath}.sha256`, `${sha256}  ${archiveName}\n`);
  return { archivePath, sha256, sizeBytes: fs.statSync(archivePath).size };
}

export function getOfflineDocsStatus() {
  const docsDir = path.join(getAppPaths().documentationDir, APP_VERSION);
  const installed = fs.existsSync(path.join(docsDir, 'index.html'));
  return {
    version: APP_VERSION,
    directory: docsDir,
    installed,
    remoteUrl: buildDocsUrl(),
  };
}

export function getDocsDeploymentStatus(repoRoot: string = process.cwd()) {
  const cfg = getDocsConfig(repoRoot);
  const git = discoverGitRepository(repoRoot);
  if (!commandExists('gh')) {
    return {
      ok: false,
      siteUrl: cfg.siteUrl,
      workflow: '.github/workflows/docs.yml',
      branch: git.branch,
      commit: git.shortSha,
      message: 'GitHub CLI (gh) is not installed; cannot query live GitHub Pages deployment status.',
      runs: [],
    };
  }
  const res = spawnSync(
    'gh',
    ['run', 'list', '--workflow=docs.yml', '--limit', '5', '--json', 'databaseId,status,conclusion,headSha,headBranch,createdAt,url'],
    { cwd: repoRoot, encoding: 'utf8', timeout: 10_000 },
  );
  if (res.status !== 0) {
    return {
      ok: false,
      siteUrl: cfg.siteUrl,
      workflow: '.github/workflows/docs.yml',
      message: (res.stderr || res.stdout || 'Failed to query GitHub Actions runs').trim(),
      runs: [],
    };
  }
  try {
    return {
      ok: true,
      siteUrl: cfg.siteUrl,
      workflow: '.github/workflows/docs.yml',
      runs: JSON.parse(res.stdout || '[]'),
    };
  } catch (err) {
    return { ok: false, siteUrl: cfg.siteUrl, message: (err as Error).message, runs: [] };
  }
}

export function runDocsDoctor(repoRoot: string = process.cwd()): Array<{
  check: string;
  status: 'PASS' | 'WARNING' | 'ERROR' | 'SKIPPED';
  message: string;
}> {
  const cfg = getDocsConfig(repoRoot);
  const docsDir = path.join(repoRoot, cfg.sourceDirectory);
  const distDir = path.join(repoRoot, cfg.outputDirectory);
  const wpConfig = path.join(docsDir, '.vitepress', 'config.mts');
  const workflow = path.join(repoRoot, '.github', 'workflows', 'docs.yml');
  const wpBin = path.join(repoRoot, 'node_modules', '.bin', process.platform === 'win32' ? 'vitepress.cmd' : 'vitepress');
  const val = fs.existsSync(docsDir) ? validateDocumentation(repoRoot) : null;

  return [
    {
      check: 'docs-directory',
      status: fs.existsSync(docsDir) ? 'PASS' : 'ERROR',
      message: fs.existsSync(docsDir) ? `Found ${docsDir}` : 'docs/ directory missing.',
    },
    {
      check: 'vitepress-dependency',
      status: fs.existsSync(wpBin) ? 'PASS' : 'ERROR',
      message: fs.existsSync(wpBin) ? 'VitePress binary installed.' : 'VitePress missing; run `npm install`.',
    },
    {
      check: 'vitepress-config',
      status: fs.existsSync(wpConfig) ? 'PASS' : 'ERROR',
      message: fs.existsSync(wpConfig) ? `Found ${wpConfig}` : 'docs/.vitepress/config.ts missing.',
    },
    {
      check: 'base-path',
      status: cfg.base.startsWith('/') && cfg.base.endsWith('/') ? 'PASS' : 'WARNING',
      message: `Configured base path: ${cfg.base}`,
    },
    {
      check: 'validation',
      status: val ? (val.ok ? 'PASS' : 'ERROR') : 'SKIPPED',
      message: val
        ? val.ok
          ? `Validated ${val.markdownFilesChecked} Markdown file(s) with 0 errors.`
          : `Found ${val.issues.length} validation issue(s).`
        : 'Skipped.',
    },
    {
      check: 'html-build',
      status: fs.existsSync(path.join(distDir, 'index.html')) ? 'PASS' : 'WARNING',
      message: fs.existsSync(path.join(distDir, 'index.html'))
        ? `Built HTML site present (${countFiles(distDir, ['.html'])} pages).`
        : 'HTML site not built yet; run `connect docs build`.',
    },
    {
      check: 'pages-workflow',
      status: fs.existsSync(workflow) ? 'PASS' : 'ERROR',
      message: fs.existsSync(workflow) ? '.github/workflows/docs.yml found.' : 'Missing .github/workflows/docs.yml.',
    },
  ];
}

export function runScreenshotPipeline(
  repoRoot: string = process.cwd(),
  options: { feature?: string; theme?: 'dark' | 'light' | 'all'; check?: boolean } = {},
) {
  const scriptPath = path.join(repoRoot, 'scripts', 'capture-screenshots.mjs');
  const manifestPath = path.join(repoRoot, 'docs', 'public', 'screenshots', 'manifest.json');

  if (options.check) {
    if (!fs.existsSync(manifestPath)) {
      return { ok: false, message: 'Screenshot manifest not found. Run `connect docs screenshots`.' };
    }
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
      screenshots: Array<{ file: string; exists?: boolean }>;
    };
    const missing = manifest.screenshots.filter(
      (s) => !fs.existsSync(path.join(repoRoot, 'docs', 'public', 'screenshots', s.file)),
    );
    return {
      ok: missing.length === 0,
      count: manifest.screenshots.length,
      missing,
      message:
        missing.length === 0
          ? `All ${manifest.screenshots.length} screenshot(s) in manifest exist.`
          : `${missing.length} screenshot(s) missing.`,
    };
  }

  if (!fs.existsSync(scriptPath)) {
    return { ok: false, message: `Screenshot script missing at ${scriptPath}` };
  }

  const args = [scriptPath];
  if (options.feature) args.push('--feature', options.feature);
  if (options.theme) args.push('--theme', options.theme);

  const res = spawnSync(process.execPath, args, {
    cwd: repoRoot,
    encoding: 'utf8',
    timeout: 240_000,
    stdio: 'inherit',
  });
  return {
    ok: res.status === 0,
    message: res.status === 0 ? 'Screenshot capture pipeline completed.' : 'Screenshot capture pipeline failed.',
  };
}
