import fs from 'node:fs';
import path from 'node:path';

export interface DocsValidationIssue {
  severity: 'error' | 'warning';
  rule: string;
  file: string;
  message: string;
}

export interface DocsValidationReport {
  ok: boolean;
  markdownFilesChecked: number;
  brokenLinks: DocsValidationIssue[];
  missingImages: DocsValidationIssue[];
  secretFindings: DocsValidationIssue[];
  issues: DocsValidationIssue[];
}

const SECRET_PATTERNS: Array<{ name: string; re: RegExp }> = [
  { name: 'private-key', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { name: 'github-pat', re: /\bgh[pousr]_[A-Za-z0-9]{36,}\b/ },
  { name: 'npm-token', re: /\bnpm_[A-Za-z0-9]{36,}\b/ },
  { name: 'aws-key', re: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: 'slack-token', re: /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/ },
];

function walkFiles(dir: string, extFilter?: string[]): string[] {
  if (!fs.existsSync(dir)) return [];
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.vitepress' || entry.name === 'cache') {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full, extFilter));
    } else if (entry.isFile()) {
      if (!extFilter || extFilter.includes(path.extname(entry.name).toLowerCase())) {
        results.push(full);
      }
    }
  }
  return results;
}

export function validateDocumentation(repoRoot: string = process.cwd()): DocsValidationReport {
  const docsDir = path.join(repoRoot, 'docs');
  const publicDir = path.join(docsDir, 'public');
  const mdFiles = walkFiles(docsDir, ['.md']).filter((f) => {
    const rel = path.relative(docsDir, f).replace(/\\/g, '/');
    return !rel.startsWith('internal/');
  });

  const brokenLinks: DocsValidationIssue[] = [];
  const missingImages: DocsValidationIssue[] = [];
  const secretFindings: DocsValidationIssue[] = [];
  const issues: DocsValidationIssue[] = [];

  for (const file of mdFiles) {
    const relFile = path.relative(repoRoot, file).replace(/\\/g, '/');
    const content = fs.readFileSync(file, 'utf8');

    // Secret scan
    for (const pat of SECRET_PATTERNS) {
      if (pat.re.test(content)) {
        const issue: DocsValidationIssue = {
          severity: 'error',
          rule: `secret-scan:${pat.name}`,
          file: relFile,
          message: `Potential secret detected (${pat.name}).`,
        };
        secretFindings.push(issue);
        issues.push(issue);
      }
    }

    // Internal link & image scan (strip fenced code blocks first)
    const stripped = content.replace(/```[\s\S]*?```/g, '');
    const imgRe = /!\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
    let m: RegExpExecArray | null;
    while ((m = imgRe.exec(stripped)) !== null) {
      const target = m[1]!;
      if (/^https?:\/\//i.test(target) || target.startsWith('data:')) continue;
      const clean = target.split('#')[0]!.split('?')[0]!;
      const resolved = clean.startsWith('/')
        ? path.join(publicDir, clean.replace(/^\/+/, ''))
        : path.resolve(path.dirname(file), clean);
      if (!fs.existsSync(resolved)) {
        const issue: DocsValidationIssue = {
          severity: 'error',
          rule: 'missing-image',
          file: relFile,
          message: `Image target not found: ${target}`,
        };
        missingImages.push(issue);
        issues.push(issue);
      }
    }

    const linkRe = /(?<!!)\[[^\]]+\]\(([^)\s#]+)(?:#[^)\s]*)?\)/g;
    while ((m = linkRe.exec(stripped)) !== null) {
      const target = m[1]!;
      if (
        /^(https?:|mailto:|tel:|conversation:|file:)/i.test(target) ||
        target.startsWith('#') ||
        target.includes('{{')
      ) {
        continue;
      }
      const clean = target.split('?')[0]!;
      if (clean.startsWith('/')) {
        const sub = clean.replace(/^\/+/, '').replace(/\.html$/, '');
        const candidates = [
          path.join(docsDir, sub),
          path.join(docsDir, `${sub}.md`),
          path.join(docsDir, sub, 'index.md'),
          path.join(publicDir, clean.replace(/^\/+/, '')),
        ];
        if (clean === '/' || candidates.some((c) => fs.existsSync(c))) continue;
      } else {
        const sub = clean.replace(/\.html$/, '');
        const candidates = [
          path.resolve(path.dirname(file), clean),
          path.resolve(path.dirname(file), `${sub}.md`),
          path.resolve(path.dirname(file), sub, 'index.md'),
        ];
        if (candidates.some((c) => fs.existsSync(c))) continue;
      }
      const issue: DocsValidationIssue = {
        severity: 'error',
        rule: 'broken-link',
        file: relFile,
        message: `Internal link target not found: ${target}`,
      };
      brokenLinks.push(issue);
      issues.push(issue);
    }
  }

  // Verify dist does not leak internal reports
  const internalInDist = path.join(docsDir, '.vitepress', 'dist', 'internal');
  if (fs.existsSync(internalInDist)) {
    issues.push({
      severity: 'error',
      rule: 'internal-leak',
      file: 'docs/.vitepress/dist/internal',
      message: 'Internal engineering reports leaked into public VitePress build output.',
    });
  }

  const errorCount = issues.filter((i) => i.severity === 'error').length;
  return {
    ok: errorCount === 0,
    markdownFilesChecked: mdFiles.length,
    brokenLinks,
    missingImages,
    secretFindings,
    issues,
  };
}
