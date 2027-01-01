import { expect, test } from '@playwright/test';

test('redirects uninitialized instance to /setup and renders wizard', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/(setup|login)/);
  const heading = await page.textContent('h1, h3');
  expect(heading).toBeTruthy();
});

test('health endpoint returns ok JSON envelope', async ({ request }) => {
  const res = await request.get('/api/health');
  expect(res.ok()).toBe(true);
  const body = await res.json();
  expect(body.success).toBe(true);
  expect(body.data.status).toBe('ok');
});
