import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from '@playwright/test';

const args = process.argv.slice(2);
const themeArgIdx = args.indexOf('--theme');
const themeFilter = themeArgIdx !== -1 ? args[themeArgIdx + 1] : 'all';
const port = Number(process.env.CONNECT_SCREENSHOT_PORT || 3180);
const mailPort = Number(process.env.CONNECT_SCREENSHOT_MAIL_PORT || 2180);
const host = '127.0.0.1';
const baseUrl = `http://${host}:${port}`;
const repoRoot = process.cwd();
const shotsRoot = path.join(repoRoot, 'docs', 'public', 'screenshots');

const tmpDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'connect-screenshots-'));
fs.mkdirSync(path.join(shotsRoot, 'onboarding'), { recursive: true });
fs.mkdirSync(path.join(shotsRoot, 'overview'), { recursive: true });
fs.mkdirSync(path.join(shotsRoot, 'email'), { recursive: true });

const sharedEnv = {
  ...process.env,
  NODE_ENV: 'production',
  CONNECT_HOME: tmpDataDir,
  CONNECT_DATA_DIR: tmpDataDir,
  HOSTQUBIX_DATA_DIR: tmpDataDir,
  HOSTQUBIX_HOST: host,
  HOSTQUBIX_WEB_PORT: String(port),
  CONNECT_MAIL_HOST: host,
  CONNECT_MAIL_PORT: String(mailPort),
  CONNECT_MAIL_ENABLED: 'true',
  HOSTQUBIX_DISABLE_KEYCHAIN: 'true',
};

async function waitForServer(url, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return true;
    } catch {
      // keep polling
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  return false;
}

async function seedDemoWorkspace(page) {
  const setupRes = await page.evaluate(async () => {
    const res = await fetch('/api/setup/complete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Demo Developer',
        email: 'demo@hostqubix.test',
        password: 'ConnectDemo!2027Strong',
        confirmPassword: 'ConnectDemo!2027Strong',
        appName: 'HostQubix Connect',
        theme: 'dark',
      }),
    });
    return { status: res.status, text: await res.text() };
  });
  if (setupRes.status !== 201) {
    throw new Error(`Demo setup failed (${setupRes.status}): ${setupRes.text}`);
  }

  // Extract CSRF token from cookie for mutating requests
  const cookies = await page.context().cookies();
  const csrf = cookies.find((c) => c.name === 'hqx_csrf')?.value || '';

  const seedResult = await page.evaluate(async (csrfToken) => {
    const headers = {
      'Content-Type': 'application/json',
      ...(csrfToken ? { 'x-hqx-csrf-token': csrfToken } : {}),
    };
    const domainsRes = await fetch('/api/mail/domains');
    const domainsJson = await domainsRes.json();
    const defaultDomainId = domainsJson?.data?.domains?.[0]?.id || 'domain_default';

    const mailboxes = [
      { displayName: 'Admin Team', username: 'admin', domainId: defaultDomainId, description: 'System alerts and workspace notices' },
      { displayName: 'Support Desk', username: 'support', domainId: defaultDomainId, description: 'Customer support local inbox' },
      { displayName: 'Auth & Security', username: 'auth', domainId: defaultDomainId, description: 'Verification codes and password resets' },
    ];
    const mbStatuses = [];
    for (const mb of mailboxes) {
      const r = await fetch('/api/mail/mailboxes', { method: 'POST', headers, body: JSON.stringify(mb) });
      mbStatuses.push(r.status);
    }

    const testSends = [
      { kind: 'html', from: 'welcome@hostqubix.test', to: 'admin@hostqubix.test', subject: 'Welcome to HostQubix Connect Mail V2' },
      { kind: 'multipart', from: 'billing@stripe.test', to: 'support@hostqubix.test', subject: 'Invoice #1042 — Local Dev Workspace' },
      { kind: 'text', from: 'security@hostqubix.test', to: 'auth@hostqubix.test', subject: 'Your verification code: 482910' },
      { kind: 'attachment', from: 'reports@hostqubix.test', to: 'admin@hostqubix.test', subject: 'Daily health & tunnel digest' },
    ];
    const sendStatuses = [];
    for (const send of testSends) {
      const r = await fetch('/api/mail/test/send', { method: 'POST', headers, body: JSON.stringify(send) });
      sendStatuses.push(r.status);
    }
    return { mbStatuses, sendStatuses };
  }, csrf);
  console.log(`[screenshots] Seeded demo mailboxes=${JSON.stringify(seedResult.mbStatuses)} emails=${JSON.stringify(seedResult.sendStatuses)}`);
}

async function applyTheme(page, theme) {
  await page.evaluate((t) => {
    if (t === 'light') {
      document.documentElement.classList.remove('dark');
      document.documentElement.style.colorScheme = 'light';
    } else {
      document.documentElement.classList.add('dark');
      document.documentElement.style.colorScheme = 'dark';
    }
    try {
      localStorage.setItem('theme', t);
    } catch {
      // ignore
    }
  }, theme);
  await page.waitForTimeout(350);
}

async function main() {
  const nextBin = path.join(repoRoot, 'node_modules', '.bin', process.platform === 'win32' ? 'next.cmd' : 'next');
  const mailBundle = path.join(repoRoot, 'dist', 'processes', 'mail.js');
  if (!fs.existsSync(path.join(repoRoot, '.next', 'BUILD_ID'))) {
    throw new Error('Next.js production build (.next/BUILD_ID) missing. Run `npm run build` first.');
  }

  console.log(`[screenshots] Starting isolated connect-web on ${baseUrl} (data: ${tmpDataDir})`);
  const server = spawn(nextBin, ['start', '-H', host, '-p', String(port)], {
    cwd: repoRoot,
    env: sharedEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let mailProc = null;
  if (fs.existsSync(mailBundle)) {
    mailProc = spawn(process.execPath, [mailBundle], {
      cwd: repoRoot,
      env: sharedEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  }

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

    // 1. Onboarding screenshots BEFORE setup completes
    const onboardingTargets = [
      { route: '/setup', file: 'onboarding/first-launch-dark.png', category: 'Onboarding', caption: 'First-time setup wizard (dark theme)', theme: 'dark', fullPage: true },
      { route: '/setup', file: 'onboarding/first-launch-light.png', category: 'Onboarding', caption: 'First-time setup wizard (light theme)', theme: 'light', fullPage: true },
    ];
    for (const t of onboardingTargets) {
      if (themeFilter !== 'all' && t.theme !== themeFilter) continue;
      await page.goto(`${baseUrl}${t.route}`, { waitUntil: 'networkidle' });
      await applyTheme(page, t.theme);
      await page.screenshot({ path: path.join(shotsRoot, t.file), fullPage: t.fullPage });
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

    // 2. Complete isolated setup & seed demo mailboxes/emails
    await page.goto(`${baseUrl}/setup`, { waitUntil: 'networkidle' });
    await seedDemoWorkspace(page);

    // 3. Capture authenticated dashboard views (viewport-framed 1440x900 for crisp hero slider)
    const dashboardTargets = [
      { route: '/', baseFile: 'overview/dashboard', category: 'Overview', caption: 'Control Center Overview' },
      { route: '/email', baseFile: 'email/overview', category: 'Email', caption: 'Connect Mail V2 Overview' },
      { route: '/email/mailboxes', baseFile: 'email/mailboxes', category: 'Email', caption: 'Multi-Mailbox Management' },
      { route: '/email/messages', baseFile: 'email/messages', category: 'Email', caption: 'All Captured Messages' },
      { route: '/email/settings', baseFile: 'email/settings', category: 'Email', caption: 'SMTP Capture Settings' },
    ];

    const themes = themeFilter === 'all' ? ['dark', 'light'] : [themeFilter];
    for (const t of dashboardTargets) {
      for (const theme of themes) {
        const file = `${t.baseFile}-${theme}.png`;
        await page.goto(`${baseUrl}${t.route}`, { waitUntil: 'networkidle' });
        await applyTheme(page, theme);
        await page.screenshot({ path: path.join(shotsRoot, file), fullPage: false });
        manifest.screenshots.push({
          file,
          src: `/screenshots/${file}`,
          category: t.category,
          caption: `${t.caption} (${theme} theme)`,
          alt: `${t.caption} (${theme} theme)`,
          theme,
        });
        console.log(`[screenshots] Captured ${file}`);
      }
    }

    fs.writeFileSync(path.join(shotsRoot, 'manifest.json'), JSON.stringify(manifest, null, 2));
    console.log(`[screenshots] Wrote manifest with ${manifest.screenshots.length} screenshot(s).`);
  } finally {
    if (browser) await browser.close();
    server.kill('SIGTERM');
    if (mailProc) mailProc.kill('SIGTERM');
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
