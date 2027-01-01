import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { detectProjectDirectory } from '@/server/projects/detector';

describe('Project framework detection', () => {
  it('detects Laravel project with artisan, composer, and Vite services', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hqx-laravel-'));
    try {
      fs.writeFileSync(path.join(dir, 'artisan'), '<?php');
      fs.writeFileSync(path.join(dir, 'composer.json'), '{}');
      fs.writeFileSync(path.join(dir, 'pnpm-lock.yaml'), '');
      fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'demo-laravel', scripts: { dev: 'vite' } }));
      const detected = detectProjectDirectory(dir);
      expect(detected.framework).toBe('laravel');
      expect(detected.packageManager).toBe('pnpm');
      expect(detected.defaultPort).toBe(8000);
      expect(detected.suggestedServices.some((s) => s.serviceType === 'worker')).toBe(true);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('detects Next.js project', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hqx-next-'));
    try {
      fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'my-next', dependencies: { next: '16.0.0' }, scripts: { dev: 'next dev' } }));
      fs.writeFileSync(path.join(dir, 'next.config.ts'), 'export default {};');
      const detected = detectProjectDirectory(dir);
      expect(detected.framework).toBe('nextjs');
      expect(detected.defaultPort).toBe(3000);
      expect(detected.suggestedServices[0]?.command).toBe('npm');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
