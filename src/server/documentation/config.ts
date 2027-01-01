import fs from 'node:fs';
import path from 'node:path';
import { loadReleaseConfig, type ReleaseConfig } from '@/server/release/manager';

export const DEFAULT_DOCS_URL = 'https://hostqubix.github.io/connect/';
export const DEFAULT_DOCS_BASE = '/connect/';

export function getDocsConfig(repoRoot: string = process.cwd()): ReleaseConfig['documentation'] {
  try {
    return loadReleaseConfig(repoRoot).documentation;
  } catch {
    return {
      enabled: true,
      engine: 'vitepress',
      sourceDirectory: 'docs',
      outputDirectory: 'docs/.vitepress/dist',
      base: DEFAULT_DOCS_BASE,
      siteUrl: DEFAULT_DOCS_URL,
      hosting: 'github-pages',
      deployThroughCI: true,
      deployOnStableRelease: true,
      generateCommandReference: true,
      generateConfigurationReference: true,
      generateApiReference: true,
      validateScreenshots: true,
      versionedDocumentation: true,
      localSearch: true,
    };
  }
}

export function buildDocsUrl(pagePath = '', version?: string, siteUrl: string = DEFAULT_DOCS_URL): string {
  const base = siteUrl.endsWith('/') ? siteUrl : `${siteUrl}/`;
  const cleanPage = pagePath.replace(/^\/+/, '');
  if (version) {
    return `${base}versions/${encodeURIComponent(version)}/${cleanPage}`;
  }
  return `${base}${cleanPage}`;
}

export function isSourceCheckoutWithDocs(repoRoot: string = process.cwd()): boolean {
  return (
    fs.existsSync(path.join(repoRoot, 'docs')) &&
    fs.existsSync(path.join(repoRoot, 'package.json'))
  );
}
