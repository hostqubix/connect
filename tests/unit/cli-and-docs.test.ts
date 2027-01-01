import { describe, expect, it } from 'vitest';
import { CLI_COMMANDS, findCommandDef, searchCommandDefs } from '@/cli/registry';
import { parseArgv } from '@/cli/output';
import { buildDocsUrl } from '@/server/documentation/config';
import { validateDocumentation } from '@/server/documentation/validator';

describe('CLI Registry & Documentation System', () => {
  it('registers all core command groups without duplicates', () => {
    const names = CLI_COMMANDS.map((c) => c.name);
    expect(new Set(names).size).toBe(names.length);
    expect(findCommandDef('start')).toBeDefined();
    expect(findCommandDef('service install')).toBeDefined();
    expect(findCommandDef('autostart enable')).toBeDefined();
    expect(findCommandDef('queue status')).toBeDefined();
    expect(findCommandDef('release')).toBeDefined();
    expect(findCommandDef('docs build')).toBeDefined();
  });

  it('supports command search and parses CLI flags cleanly', () => {
    const hits = searchCommandDefs('tunnel');
    expect(hits.length).toBeGreaterThan(0);
    const parsed = parseArgv(['start', '--port', '3090', '--no-browser', '--json', '-y']);
    expect(parsed.positionals).toEqual(['start']);
    expect(parsed.flags).toEqual({
      port: '3090',
      'no-browser': true,
      json: true,
      yes: true,
    });
  });

  it('builds GitHub Pages URLs with version awareness', () => {
    expect(buildDocsUrl('getting-started/installation.html')).toBe(
      'https://hostqubix.github.io/connect/getting-started/installation.html',
    );
    expect(buildDocsUrl('cli/index.html', '1.4.0')).toBe(
      'https://hostqubix.github.io/connect/versions/1.4.0/cli/index.html',
    );
  });

  it('validates repository Markdown documentation with zero errors', () => {
    const report = validateDocumentation(process.cwd());
    expect(report.markdownFilesChecked).toBeGreaterThan(100);
    expect(report.secretFindings).toHaveLength(0);
    expect(report.brokenLinks).toHaveLength(0);
    expect(report.missingImages).toHaveLength(0);
    expect(report.ok).toBe(true);
  });
});
