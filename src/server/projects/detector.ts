import fs from 'node:fs';
import path from 'node:path';
import { validateProjectPath } from '@/server/security/validation';

export interface SuggestedService {
  name: string;
  serviceType: string;
  command: string;
  args: string[];
  port: number | null;
  protocol: 'http' | 'https';
}

export interface ProjectDetectionResult {
  directoryPath: string;
  suggestedName: string;
  framework: string;
  packageManager: string | null;
  defaultPort: number | null;
  detectedFiles: string[];
  availableScripts: Record<string, string>;
  suggestedServices: SuggestedService[];
  hasDocker: boolean;
}

const KNOWN_MARKERS = [
  'package.json',
  'pnpm-lock.yaml',
  'yarn.lock',
  'package-lock.json',
  'bun.lock',
  'bun.lockb',
  'composer.json',
  'artisan',
  'next.config.js',
  'next.config.mjs',
  'next.config.ts',
  'vite.config.js',
  'vite.config.ts',
  'vite.config.mjs',
  'nuxt.config.ts',
  'nuxt.config.js',
  'angular.json',
  'svelte.config.js',
  'requirements.txt',
  'pyproject.toml',
  'manage.py',
  'go.mod',
  'Cargo.toml',
  'Dockerfile',
  'docker-compose.yml',
  'docker-compose.yaml',
  'compose.yml',
  'compose.yaml',
];

function safeReadJson(filePath: string): Record<string, unknown> | null {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8')) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function detectProjectDirectory(rawDir: string): ProjectDetectionResult {
  const dir = validateProjectPath(rawDir);
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
    throw new Error(`Directory does not exist or is not accessible: ${dir}`);
  }

  const detectedFiles = KNOWN_MARKERS.filter((f) => fs.existsSync(path.join(dir, f)));
  const fileSet = new Set(detectedFiles);

  let packageManager: string | null = null;
  if (fileSet.has('pnpm-lock.yaml')) packageManager = 'pnpm';
  else if (fileSet.has('yarn.lock')) packageManager = 'yarn';
  else if (fileSet.has('bun.lock') || fileSet.has('bun.lockb')) packageManager = 'bun';
  else if (fileSet.has('package-lock.json') || fileSet.has('package.json')) packageManager = 'npm';

  const pkg = fileSet.has('package.json') ? safeReadJson(path.join(dir, 'package.json')) : null;
  const scripts = (pkg?.scripts as Record<string, string>) || {};
  const deps: Record<string, string> = {
    ...((pkg?.dependencies as Record<string, string>) || {}),
    ...((pkg?.devDependencies as Record<string, string>) || {}),
  };

  let framework = 'custom';
  let defaultPort: number | null = null;
  const suggestedServices: SuggestedService[] = [];
  const runPrefix = packageManager === 'npm' ? ['run'] : [];

  if (fileSet.has('artisan') && fileSet.has('composer.json')) {
    framework = 'laravel';
    defaultPort = 8000;
    suggestedServices.push({
      name: 'Laravel Server',
      serviceType: 'web',
      command: 'php',
      args: ['artisan', 'serve', '--host=127.0.0.1', '--port=8000'],
      port: 8000,
      protocol: 'http',
    });
    if (scripts.dev) {
      suggestedServices.push({
        name: 'Vite Dev Server',
        serviceType: 'vite',
        command: packageManager || 'npm',
        args: [...runPrefix, 'dev'],
        port: 5173,
        protocol: 'http',
      });
    }
    suggestedServices.push({
      name: 'Queue Worker',
      serviceType: 'worker',
      command: 'php',
      args: ['artisan', 'queue:work'],
      port: null,
      protocol: 'http',
    });
    suggestedServices.push({
      name: 'Scheduler',
      serviceType: 'scheduler',
      command: 'php',
      args: ['artisan', 'schedule:work'],
      port: null,
      protocol: 'http',
    });
  } else if (deps.next || fileSet.has('next.config.ts') || fileSet.has('next.config.mjs') || fileSet.has('next.config.js')) {
    framework = 'nextjs';
    defaultPort = 3000;
  } else if (deps.nuxt || fileSet.has('nuxt.config.ts') || fileSet.has('nuxt.config.js')) {
    framework = 'nuxt';
    defaultPort = 3000;
  } else if (deps['@sveltejs/kit'] || fileSet.has('svelte.config.js')) {
    framework = 'sveltekit';
    defaultPort = 5173;
  } else if (deps['@angular/core'] || fileSet.has('angular.json')) {
    framework = 'angular';
    defaultPort = 4200;
  } else if (deps['@nestjs/core']) {
    framework = 'nestjs';
    defaultPort = 3000;
  } else if (deps.fastify) {
    framework = 'fastify';
    defaultPort = 3000;
  } else if (deps.express) {
    framework = 'express';
    defaultPort = 3000;
  } else if (deps.vue) {
    framework = 'vue';
    defaultPort = 5173;
  } else if (deps.react && deps.vite) {
    framework = 'react-vite';
    defaultPort = 5173;
  } else if (deps.vite || fileSet.has('vite.config.ts') || fileSet.has('vite.config.js')) {
    framework = 'vite';
    defaultPort = 5173;
  } else if (fileSet.has('manage.py')) {
    framework = 'django';
    defaultPort = 8000;
    suggestedServices.push({
      name: 'Django Server',
      serviceType: 'web',
      command: 'python3',
      args: ['manage.py', 'runserver', '127.0.0.1:8000'],
      port: 8000,
      protocol: 'http',
    });
  } else if (fileSet.has('requirements.txt') || fileSet.has('pyproject.toml')) {
    const reqText = fileSet.has('requirements.txt')
      ? fs.readFileSync(path.join(dir, 'requirements.txt'), 'utf8').toLowerCase()
      : '';
    if (reqText.includes('fastapi')) {
      framework = 'fastapi';
      defaultPort = 8000;
    } else if (reqText.includes('flask')) {
      framework = 'flask';
      defaultPort = 5000;
    } else {
      framework = 'python';
      defaultPort = 8000;
    }
  } else if (fileSet.has('go.mod')) {
    framework = 'go';
    defaultPort = 8080;
  } else if (fileSet.has('Cargo.toml')) {
    framework = 'rust';
    defaultPort = 8080;
  } else if (fileSet.has('composer.json')) {
    framework = 'php';
    defaultPort = 8000;
  } else if (fs.existsSync(path.join(dir, 'index.html'))) {
    framework = 'static';
    defaultPort = 8080;
  }

  if (suggestedServices.length === 0 && scripts.dev && packageManager) {
    suggestedServices.push({
      name: 'Dev Server',
      serviceType: 'web',
      command: packageManager,
      args: [...runPrefix, 'dev'],
      port: defaultPort,
      protocol: 'http',
    });
  } else if (suggestedServices.length === 0 && scripts.start && packageManager) {
    suggestedServices.push({
      name: 'App Server',
      serviceType: 'web',
      command: packageManager,
      args: [...runPrefix, 'start'],
      port: defaultPort,
      protocol: 'http',
    });
  }

  const rawName = (typeof pkg?.name === 'string' && pkg.name.trim()) || path.basename(dir);

  return {
    directoryPath: dir,
    suggestedName: rawName.replace(/^@[^/]+\//, ''),
    framework,
    packageManager,
    defaultPort,
    detectedFiles,
    availableScripts: scripts,
    suggestedServices,
    hasDocker:
      fileSet.has('Dockerfile') ||
      fileSet.has('docker-compose.yml') ||
      fileSet.has('docker-compose.yaml') ||
      fileSet.has('compose.yml') ||
      fileSet.has('compose.yaml'),
  };
}
