import { expect, test } from '@playwright/test';

const BASE = process.env.DOCS_BASE_URL || 'http://127.0.0.1:4174/connect/';

test.describe('Generated Static HTML Documentation Website', () => {
  test('homepage renders hero, install command, and links', async ({ page }) => {
    await page.goto(BASE);
    await expect(page.getByRole('heading', { name: /HostQubix Connect/i }).first()).toBeVisible();
    await expect(page.locator('body')).toContainText('npm install -g @hostqubix/connect');
  });

  test('installation page renders accessible platform tabs', async ({ page }) => {
    await page.goto(`${BASE}getting-started/installation.html`);
    await expect(page.getByRole('tab', { name: 'Windows' })).toBeVisible();
    await page.getByRole('tab', { name: 'Windows' }).click();
    await expect(page.locator('body')).toContainText('winget');
  });

  test('CLI command reference and changelog load cleanly', async ({ page }) => {
    await page.goto(`${BASE}cli/command-reference.html`);
    await expect(page.locator('body')).toContainText('connect service install');
    await page.goto(`${BASE}releases/versioning.html`);
    await expect(page.locator('body')).toContainText('1.9.9');
  });

  test('404 page works for missing routes', async ({ page }) => {
    const res = await page.goto(`${BASE}does-not-exist-xyz.html`);
    expect([200, 404]).toContain(res?.status() ?? 0);
    await expect(page.locator('body')).toContainText(/404|not found/i);
  });
});
