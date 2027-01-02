import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';

const externals = [
  'better-sqlite3',
  '@node-rs/argon2',
  'ws',
  'nodemailer',
  'smtp-server',
  'mailparser',
  'sanitize-html',
  'fastify',
  'qrcode',
];

async function run() {
  fs.mkdirSync('dist/processes', { recursive: true });
  fs.mkdirSync('dist/scripts', { recursive: true });
  fs.mkdirSync('dist/cli', { recursive: true });

  const entries = [
    { in: 'processes/worker.ts', out: 'dist/processes/worker.js' },
    { in: 'processes/gateway.ts', out: 'dist/processes/gateway.js' },
    { in: 'processes/mail.ts', out: 'dist/processes/mail.js' },
    { in: 'scripts/start.ts', out: 'dist/scripts/start.js' },
    { in: 'scripts/stop.ts', out: 'dist/scripts/stop.js' },
    { in: 'scripts/restart.ts', out: 'dist/scripts/restart.js' },
    { in: 'scripts/status.ts', out: 'dist/scripts/status.js' },
    { in: 'scripts/logs.ts', out: 'dist/scripts/logs.js' },
    { in: 'scripts/doctor.ts', out: 'dist/scripts/doctor.js' },
    { in: 'scripts/maintenance.ts', out: 'dist/scripts/maintenance.js' },
    { in: 'src/cli/index.ts', out: 'dist/cli/index.js', banner: '#!/usr/bin/env node' },
  ].filter((e) => fs.existsSync(e.in));

  await Promise.all(
    entries.map((entry) =>
      build({
        entryPoints: [entry.in],
        outfile: entry.out,
        bundle: true,
        platform: 'node',
        target: 'node20',
        format: 'cjs',
        sourcemap: true,
        external: externals,
        ...(entry.banner ? { banner: { js: entry.banner } } : {}),
        alias: {
          '@': path.resolve(process.cwd(), 'src'),
        },
      }),
    ),
  );

  // Build Ink 7 interactive TUI as ESM (.mjs) so CJS CLI can load it via dynamic import()
  if (fs.existsSync('src/cli/tui/index.tsx')) {
    await build({
      entryPoints: ['src/cli/tui/index.tsx'],
      outfile: 'dist/cli/tui.mjs',
      bundle: true,
      platform: 'node',
      target: 'node22',
      format: 'esm',
      jsx: 'automatic',
      sourcemap: true,
      external: [
        ...externals,
        'ink',
        'ink-text-input',
        'react',
        'react/jsx-runtime',
        'pidusage',
        'strip-ansi',
        'wrap-ansi',
        'string-width',
      ],
      alias: {
        '@': path.resolve(process.cwd(), 'src'),
      },
    });
  }

  if (fs.existsSync('dist/cli/index.js') && process.platform !== 'win32') {
    fs.chmodSync('dist/cli/index.js', 0o755);
  }
  console.log(`Built ${entries.length} process/script/cli bundles + tui.mjs into dist/.`);
}

run().catch((err) => {
  console.error('Process build failed:', err);
  process.exit(1);
});
