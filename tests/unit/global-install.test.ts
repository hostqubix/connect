import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkNodeCompatibility, resolvePackageMetadata } from '@/config/version';

const repoRoot = path.resolve(import.meta.dirname, '..', '..');

describe('Global npm Installation Readiness', () => {
  it('declares valid global CLI package metadata without deprecated properties', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8')) as Record<string, unknown>;
    expect(pkg.name).toBe('@hostqubix/connect');
    expect(pkg.private).toBe(false);
    expect(pkg.license).toBe('MIT');
    expect(pkg.bin).toEqual({ connect: './dist/cli/index.js' });
    expect(pkg.publishConfig).toEqual({ access: 'public' });
    expect(pkg.engines).toEqual({ node: '>=24.0.0' });
    expect(pkg.preferGlobal).toBeUndefined();
    expect((pkg.files as string[])).toContain('!.next/types/');
    expect((pkg.files as string[])).toContain('dist/');
    expect((pkg.files as string[])).toContain('drizzle/');
    expect((pkg.files as string[])).toContain('resources/');
  });

  it('validates Node.js engine compatibility accurately', () => {
    expect(checkNodeCompatibility('24.0.0').ok).toBe(true);
    expect(checkNodeCompatibility('v26.15.1').ok).toBe(true);
    const old22 = checkNodeCompatibility('22.12.0');
    expect(old22.ok).toBe(false);
    expect(old22.message).toContain('>=24.0.0');
    const old20 = checkNodeCompatibility('20.18.0');
    expect(old20.ok).toBe(false);
  });

  it('resolves package metadata relative to module path and fails clearly when missing', () => {
    const origCwd = process.cwd();
    const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'connect-no-pkg-'));
    try {
      process.chdir(os.tmpdir());
      const meta = resolvePackageMetadata(path.join(repoRoot, 'src', 'cli'));
      expect(meta.name).toBe('@hostqubix/connect');
      expect(meta.packageRoot).toBe(repoRoot);
      expect(() => resolvePackageMetadata(emptyDir)).toThrow(/Unable to locate valid @hostqubix\/connect package\.json/);
    } finally {
      process.chdir(origCwd);
      fs.rmSync(emptyDir, { recursive: true, force: true });
    }
  });

  it('builds CLI entrypoint with executable Node shebang, LF line endings, and companion bundles', () => {
    const cliPath = path.join(repoRoot, 'dist', 'cli', 'index.js');
    if (!fs.existsSync(cliPath)) return; // Covered after npm run build
    const head = fs.readFileSync(cliPath, 'utf8').slice(0, 64);
    expect(head.startsWith('#!/usr/bin/env node\n')).toBe(true);
    expect(head).not.toContain('\r\n');
    if (process.platform !== 'win32') {
      const mode = fs.statSync(cliPath).mode & 0o111;
      expect(mode).toBeGreaterThan(0);
    }
    expect(fs.existsSync(path.join(repoRoot, 'dist', 'cli', 'tui.mjs'))).toBe(true);
    expect(fs.existsSync(path.join(repoRoot, 'dist', 'processes', 'worker.js'))).toBe(true);
    expect(fs.existsSync(path.join(repoRoot, 'dist', 'processes', 'gateway.js'))).toBe(true);
    expect(fs.existsSync(path.join(repoRoot, 'dist', 'processes', 'mail.js'))).toBe(true);
  });

  it('promotes global npm install consistently across README and installation guide', () => {
    const readme = fs.readFileSync(path.join(repoRoot, 'README.md'), 'utf8');
    const installDoc = fs.readFileSync(path.join(repoRoot, 'docs', 'getting-started', 'installation.md'), 'utf8');

    for (const content of [readme, installDoc]) {
      expect(content).toContain('npm install -g @hostqubix/connect');
      expect(content).toContain('connect --version');
      expect(content).toContain('connect doctor');
      expect(content).not.toMatch(/once published/i);
    }
    expect(readme).not.toContain('img.shields.io/badge/version-1.4.2');
    expect(readme).toContain('img.shields.io/npm/v/@hostqubix/connect');
    expect(installDoc).toContain('PowerShell');
    expect(installDoc).toContain('PATH');
  });
});
