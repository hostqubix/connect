import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from '@playwright/test';

const args = process.argv.slice(2);
const themeArgIdx = args.indexOf('--theme');
const themeFilter = themeArgIdx !== -1 ? args[themeArgIdx + 1] : 'all';
const port = Number(process.env.CONNECT_SCREENSHOT_PORT || 3180);
const host = '127.0.0.1';
const baseUrl = `http://${host}:${port}`;
const repoRoot = process.cwd();
const shotsRoot = path.join(repoRoot, 'docs', 'public', 'screenshots');

const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'connect-screenshots-'));
fs.mkdirSync(path.join(shotsRoot, 'onboarding'), { recursive: true });
fs.mkdirSync(path.join(shotsRoot, 'overview'), { recursive: true });

async function waitForServer(url, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return true;
    } catch {
      // keep polling
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

async function main() {
  const nextBin = path.join(repoRoot, 'node_modules', '.bin', process.platform === 'win32' ? 'next.cmd' : 'next');
  if (!fs.existsSync(path.join(repoRoot, '.next', 'BUILD_ID'))) {
    throw new Error('Next.js production build (.next/BUILD_ID) missing. Run `npm run build` first.');
  }

  console.log(`[screenshots] Starting isolated connect-web on ${baseUrl} (data: ${tmpDataDir})`);
  const server = spawn(nextBin, ['start', '-H', host, '-p', String(port)], {
    cwd: repoRoot,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      CONNECT_HOME: tmpDataDir,
      CONNECT_DATA_DIR: tmpDataDir,
      HOSTQUBIX_DATA_DIR: tmpDataDir,
      HOSTQUBIX_HOST: host,
      HOSTQUBIX_WEB_PORT: String(port),
      HOSTQUBIX_DISABLE_KEYCHAIN: 'true',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const manifest = {
    generatedAt: new Date().toISOString(),
    viewport: { width: 1440, height: 900 },
    screenshots: [],
  };

  let browser;
  try {
    const ready = await waitForServer(`${baseUrl}/api/health`);
    if (!ready) {
      throw new Error(`Timed out waiting for ${baseUrl}/api/health`);
    }

    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();

    const targets = [
      { route: '/setup', file: 'onboarding/first-launch-dark.png', category: 'Onboarding', caption: 'First-time setup wizard (dark theme)', theme: 'dark' },
      { route: '/setup', file: 'onboarding/first-launch-light.png', category: 'Onboarding', caption: 'First-time setup wizard (light theme)', theme: 'light' },
    ];

    for (const t of targets) {
      if (themeFilter !== 'all' && t.theme !== themeFilter) continue;
      await page.goto(`${baseUrl}${t.route}`, { waitUntil: 'networkidle' });
      await page.evaluate((theme) => {
        if (theme === 'light') document.documentElement.classList.remove('dark');
        else document.documentElement.classList.add('dark');
      }, t.theme);
      await page.waitForTimeout(300);
      const outPath = path.join(shotsRoot, t.file);
      await page.screenshot({ path: outPath, fullPage: true });
      manifest.screenshots.push({
        file: t.file,
        src: `/screenshots/${t.file}`,
        category: t.category,
        caption: t.caption,
        alt: t.caption,
        theme: t.theme,
      });
      console.log(`[screenshots] Captured ${t.file}`);
    }

    fs.writeFileSync(path.join(shotsRoot, 'manifest.json'), JSON.stringify(manifest, null, 2));
    console.log(`[screenshots] Wrote manifest with ${manifest.screenshots.length} screenshot(s).`);
  } finally {
    if (browser) await browser.close();
    server.kill('SIGTERM');
    try {
      fs.rmSync(tmpDataDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup error
    }
  }
}

main().catch((err) => {
  console.error('[screenshots] Failed:', err.message);
  process.exit(1);
});
