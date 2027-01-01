import fs from 'node:fs';
import path from 'node:path';
import { APP_VERSION, DEFAULT_GATEWAY_PORT, DEFAULT_HOST, DEFAULT_WEB_PORT, DEFAULT_RETENTION_DAYS } from '@/config/constants';
import { CLI_COMMANDS, EXIT_CODES, GLOBAL_OPTIONS } from '@/cli/registry';
import { getDocsConfig } from './config';

function ensureDir(dir: string) {
  fs.mkdirSync(dir, { recursive: true });
}

function discoverApiRoutes(repoRoot: string): Array<{ method: string; path: string; file: string }> {
  const apiRoot = path.join(repoRoot, 'src', 'app', 'api');
  if (!fs.existsSync(apiRoot)) return [];
  const routes: Array<{ method: string; path: string; file: string }> = [];

  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name === 'route.ts') {
        const rel = path.relative(apiRoot, full).replace(/\\/g, '/').replace(/\/route\.ts$/, '');
        const routePath = `/api/${rel}`;
        const src = fs.readFileSync(full, 'utf8');
        const methods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].filter((m) =>
          new RegExp(`export\\s+(async\\s+)?function\\s+${m}\\b`).test(src),
        );
        for (const method of methods) {
          routes.push({ method, path: routePath, file: path.relative(repoRoot, full).replace(/\\/g, '/') });
        }
      }
    }
  };
  walk(apiRoot);
  return routes.sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method));
}

export function generateDocumentationArtifacts(
  repoRoot: string = process.cwd(),
  options: { commands?: boolean; configuration?: boolean; api?: boolean; releases?: boolean; all?: boolean } = { all: true },
): { generatedFiles: string[] } {
  const runAll = options.all || (!options.commands && !options.configuration && !options.api && !options.releases);
  const docsDir = path.join(repoRoot, 'docs');
  const genDir = path.join(docsDir, '.vitepress', 'generated');
  ensureDir(genDir);
  const generatedFiles: string[] = [];
  const cfg = getDocsConfig(repoRoot);

  // Always write platforms & versions metadata
  const platformsJson = {
    platforms: [
      { os: 'Windows', arch: 'x64 / ARM64', serviceUser: 'Task Scheduler', serviceSystem: 'Windows Service (WinSW)', status: 'Supported (adapter implemented)' },
      { os: 'macOS', arch: 'Intel / Apple Silicon', serviceUser: 'LaunchAgent', serviceSystem: 'LaunchDaemon', status: 'Supported (verified locally)' },
      { os: 'Linux', arch: 'x64 / ARM64', serviceUser: 'systemd --user', serviceSystem: 'systemd system', status: 'Supported (adapter implemented)' },
      { os: 'WSL', arch: 'x64 / ARM64', serviceUser: 'systemd (if enabled)', serviceSystem: 'Manual background', status: 'Supported with caveats' },
    ],
  };
  const platPath = path.join(genDir, 'platforms.json');
  fs.writeFileSync(platPath, JSON.stringify(platformsJson, null, 2));
  generatedFiles.push('docs/.vitepress/generated/platforms.json');

  const versionsJson = {
    current: APP_VERSION,
    siteUrl: cfg.siteUrl,
    base: cfg.base,
    versions: [{ label: `v${APP_VERSION} (latest)`, version: APP_VERSION, link: cfg.base }],
    generatedAt: new Date().toISOString(),
  };
  const verPath = path.join(genDir, 'versions.json');
  fs.writeFileSync(verPath, JSON.stringify(versionsJson, null, 2));
  generatedFiles.push('docs/.vitepress/generated/versions.json');

  if (runAll || options.commands) {
    const commandsJson = {
      version: APP_VERSION,
      globalOptions: GLOBAL_OPTIONS,
      exitCodes: EXIT_CODES,
      commands: CLI_COMMANDS,
    };
    fs.writeFileSync(path.join(genDir, 'commands.json'), JSON.stringify(commandsJson, null, 2));
    generatedFiles.push('docs/.vitepress/generated/commands.json');

    const cliDir = path.join(docsDir, 'cli');
    ensureDir(cliDir);
    const lines: string[] = [
      '# Complete CLI Command Reference',
      '',
      '> Auto-generated from `src/cli/registry.ts`. Do not edit manually; run `connect docs generate --commands`.',
      '',
      `Total registered commands: **${CLI_COMMANDS.length}**`,
      '',
      '| Command | Group | Permissions | JSON | Description |',
      '|---|---|---|---|---|',
      ...CLI_COMMANDS.map(
        (c) =>
          `| \`connect ${c.name}\` | ${c.group} | ${c.permissions} | ${c.jsonSupport ? 'Yes' : 'No'} | ${c.description.replace(/\|/g, '\\|')} |`,
      ),
      '',
      '## Global Options',
      '',
      '| Option | Default | Description |',
      '|---|---|---|',
      ...GLOBAL_OPTIONS.map((o) => `| \`${o.flag}\` | ${o.defaultValue ?? '—'} | ${o.description} |`),
      '',
      '## Exit Codes',
      '',
      '| Code | Meaning |',
      '|---|---|',
      ...EXIT_CODES.map((e) => `| \`${e.code}\` | ${e.meaning} |`),
      '',
    ];
    fs.writeFileSync(path.join(cliDir, 'command-reference.md'), lines.join('\n'));
    generatedFiles.push('docs/cli/command-reference.md');
  }

  if (runAll || options.configuration) {
    const configJson = {
      version: APP_VERSION,
      ports: {
        web: DEFAULT_WEB_PORT,
        gateway: DEFAULT_GATEWAY_PORT,
        host: DEFAULT_HOST,
      },
      retentionDays: DEFAULT_RETENTION_DAYS,
      environmentVariables: [
        { name: 'CONNECT_HOME', type: 'string', default: 'OS AppData', description: 'Root directory for all Connect local data' },
        { name: 'CONNECT_DATA_DIR', type: 'string', default: 'OS AppData', description: 'Alias for CONNECT_HOME' },
        { name: 'HOSTQUBIX_HOST', type: 'string', default: DEFAULT_HOST, description: 'Bind host for web & gateway' },
        { name: 'HOSTQUBIX_WEB_PORT', type: 'number', default: String(DEFAULT_WEB_PORT), description: 'Web dashboard port' },
        { name: 'HOSTQUBIX_GATEWAY_PORT', type: 'number', default: String(DEFAULT_GATEWAY_PORT), description: 'Reverse proxy gateway port' },
        { name: 'HOSTQUBIX_ENCRYPTION_KEY', type: 'string', default: 'Auto-generated', description: 'Optional 32-byte hex/base64 master encryption key' },
        { name: 'HOSTQUBIX_DISABLE_KEYCHAIN', type: 'boolean', default: 'false', description: 'Force 0600 key-file storage instead of OS keychain' },
        { name: 'CONNECT_DOCS_BASE', type: 'string', default: cfg.base, description: 'Override VitePress base path' },
      ],
    };
    fs.writeFileSync(path.join(genDir, 'configuration.json'), JSON.stringify(configJson, null, 2));
    generatedFiles.push('docs/.vitepress/generated/configuration.json');

    const cfgDir = path.join(docsDir, 'configuration');
    ensureDir(cfgDir);
    const lines = [
      '# Default Configuration Reference',
      '',
      '> Auto-generated from `src/config/constants.ts`. Run `connect docs generate --configuration` to refresh.',
      '',
      '## Network Defaults',
      '',
      '| Setting | Default | Environment Variable |',
      '|---|---|---|',
      `| Bind Host | \`${DEFAULT_HOST}\` | \`HOSTQUBIX_HOST\` |`,
      `| Web Dashboard Port | \`${DEFAULT_WEB_PORT}\` | \`HOSTQUBIX_WEB_PORT\` |`,
      `| Gateway Proxy Port | \`${DEFAULT_GATEWAY_PORT}\` | \`HOSTQUBIX_GATEWAY_PORT\` |`,
      '',
      '## Default Log Retention Policies (Days)',
      '',
      '| Category | Retention (Days) |',
      '|---|---|',
      ...Object.entries(DEFAULT_RETENTION_DAYS).map(([k, v]) => `| \`${k}\` | ${v} |`),
      '',
    ];
    fs.writeFileSync(path.join(cfgDir, 'defaults.md'), lines.join('\n'));
    generatedFiles.push('docs/configuration/defaults.md');
  }

  if (runAll || options.api) {
    const routes = discoverApiRoutes(repoRoot);
    const paths: Record<string, Record<string, unknown>> = {};
    for (const r of routes) {
      const openapiPath = r.path.replace(/\[([^\]]+)\]/g, '{$1}');
      if (!paths[openapiPath]) paths[openapiPath] = {};
      paths[openapiPath][r.method.toLowerCase()] = {
        summary: `${r.method} ${openapiPath}`,
        tags: [openapiPath.split('/')[2] || 'system'],
        responses: {
          '200': { description: 'OK' },
          '401': { description: 'Authentication required' },
          '403': { description: 'Forbidden / CSRF / Host validation failed' },
        },
      };
    }

    const openapi = {
      openapi: '3.1.0',
      info: {
        title: 'HostQubix Connect Local Management API',
        version: APP_VERSION,
        description:
          'Local loopback REST API exposed by connect-web (127.0.0.1:3080). Do not expose management APIs through public tunnels.',
      },
      servers: [{ url: `http://${DEFAULT_HOST}:${DEFAULT_WEB_PORT}` }],
      paths,
    };

    const apiDir = path.join(docsDir, 'api');
    ensureDir(apiDir);
    fs.writeFileSync(path.join(apiDir, 'openapi.json'), JSON.stringify(openapi, null, 2));
    generatedFiles.push('docs/api/openapi.json');

    const refLines = [
      '# REST API Reference',
      '',
      '> Auto-generated from `src/app/api/**/route.ts`. See also [openapi.json](./openapi.json).',
      '',
      `Total discovered endpoints: **${routes.length}**`,
      '',
      '| Method | Path | Source |',
      '|---|---|---|',
      ...routes.map((r) => `| \`${r.method}\` | \`${r.path.replace(/\[([^\]]+)\]/g, '{$1}')}\` | \`${r.file}\` |`),
      '',
    ];
    fs.writeFileSync(path.join(apiDir, 'reference.md'), refLines.join('\n'));
    generatedFiles.push('docs/api/reference.md');
  }

  if (runAll || options.releases) {
    const changelogSrc = path.join(repoRoot, 'CHANGELOG.md');
    const relDir = path.join(docsDir, 'releases', 'changelog');
    ensureDir(relDir);
    if (fs.existsSync(changelogSrc)) {
      const content = fs.readFileSync(changelogSrc, 'utf8');
      // Rewrite relative repo file links so VitePress doesn't treat them as broken internal doc links
      const sanitized = content.replace(/\]\((?!https?:|\/|#|\.)([^)]+)\)/g, '](https://github.com/hostqubix/connect/blob/main/$1)');
      fs.writeFileSync(path.join(relDir, 'index.md'), sanitized);
      generatedFiles.push('docs/releases/changelog/index.md');
    }
  }

  return { generatedFiles };
}
