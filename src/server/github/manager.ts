import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { commandExists } from '@/server/platforms';

export interface GitRepositoryInfo {
  isGitRepo: boolean;
  root: string | null;
  remoteName: string;
  remoteUrl: string | null;
  owner: string | null;
  repo: string | null;
  isOfficialHostQubixConnect: boolean;
  branch: string | null;
  defaultBranch: string;
  commitSha: string | null;
  shortSha: string | null;
  clean: boolean;
  staged: string[];
  unstaged: string[];
  untracked: string[];
  ahead: number;
  behind: number;
  localTags: string[];
  remoteTags: string[];
  packageVersion: string | null;
  ghCliInstalled: boolean;
  ghAuthenticated: boolean;
  ghUser: string | null;
}

function runGit(args: string[], cwd: string): { ok: boolean; stdout: string; stderr: string } {
  try {
    const res = spawnSync('git', args, {
      cwd,
      encoding: 'utf8',
      timeout: 10_000,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return {
      ok: res.status === 0,
      stdout: (res.stdout || '').trim(),
      stderr: (res.stderr || '').trim(),
    };
  } catch (err) {
    return { ok: false, stdout: '', stderr: (err as Error).message };
  }
}

export function parseGitHubRemote(remoteUrl: string | null): { owner: string | null; repo: string | null } {
  if (!remoteUrl) return { owner: null, repo: null };
  // Matches git@github.com:owner/repo.git or https://github.com/owner/repo.git
  const sshMatch = remoteUrl.match(/github\.com[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?$/i);
  if (sshMatch?.[1] && sshMatch?.[2]) {
    return { owner: sshMatch[1], repo: sshMatch[2] };
  }
  return { owner: null, repo: null };
}

export function checkGitHubCliAuth(): { installed: boolean; authenticated: boolean; user: string | null; details: string } {
  if (!commandExists('gh')) {
    return {
      installed: false,
      authenticated: false,
      user: null,
      details: 'GitHub CLI (gh) is not installed. Install from https://cli.github.com/',
    };
  }
  const res = spawnSync('gh', ['auth', 'status'], {
    encoding: 'utf8',
    timeout: 8000,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const output = `${res.stdout || ''}\n${res.stderr || ''}`.trim();
  const userMatch = output.match(/Logged in to github\.com account\s+([A-Za-z0-9-]+)/i);
  return {
    installed: true,
    authenticated: res.status === 0,
    user: userMatch?.[1] ?? null,
    details: output || (res.status === 0 ? 'Authenticated' : 'Not authenticated'),
  };
}

export function discoverGitRepository(repoPath: string = process.cwd()): GitRepositoryInfo {
  const cwd = path.resolve(repoPath);
  const rootRes = runGit(['rev-parse', '--show-toplevel'], cwd);
  const isGitRepo = rootRes.ok && Boolean(rootRes.stdout);
  const root = isGitRepo ? rootRes.stdout : null;

  const ghAuth = checkGitHubCliAuth();

  if (!isGitRepo || !root) {
    return {
      isGitRepo: false,
      root: null,
      remoteName: 'origin',
      remoteUrl: null,
      owner: null,
      repo: null,
      isOfficialHostQubixConnect: false,
      branch: null,
      defaultBranch: 'main',
      commitSha: null,
      shortSha: null,
      clean: false,
      staged: [],
      unstaged: [],
      untracked: [],
      ahead: 0,
      behind: 0,
      localTags: [],
      remoteTags: [],
      packageVersion: null,
      ghCliInstalled: ghAuth.installed,
      ghAuthenticated: ghAuth.authenticated,
      ghUser: ghAuth.user,
    };
  }

  const remoteName = 'origin';
  const remoteRes = runGit(['remote', 'get-url', remoteName], root);
  const remoteUrl = remoteRes.ok ? remoteRes.stdout : null;
  const { owner, repo } = parseGitHubRemote(remoteUrl);
  const isOfficialHostQubixConnect =
    owner?.toLowerCase() === 'hostqubix' && repo?.toLowerCase() === 'connect';

  const branchRes = runGit(['rev-parse', '--abbrev-ref', 'HEAD'], root);
  const branch = branchRes.ok ? branchRes.stdout : null;

  const headRef = runGit(['symbolic-ref', 'refs/remotes/origin/HEAD'], root);
  const defaultBranch = headRef.ok ? headRef.stdout.replace(/^refs\/remotes\/origin\//, '') : 'main';

  const shaRes = runGit(['rev-parse', 'HEAD'], root);
  const commitSha = shaRes.ok ? shaRes.stdout : null;
  const shortSha = commitSha ? commitSha.slice(0, 7) : null;

  const statusRes = runGit(['status', '--porcelain'], root);
  const staged: string[] = [];
  const unstaged: string[] = [];
  const untracked: string[] = [];
  if (statusRes.ok && statusRes.stdout) {
    for (const line of statusRes.stdout.split(/\r?\n/)) {
      if (!line) continue;
      const x = line[0] ?? ' ';
      const y = line[1] ?? ' ';
      const file = line.slice(3).trim();
      if (x === '?' && y === '?') {
        untracked.push(file);
      } else {
        if (x !== ' ') staged.push(file);
        if (y !== ' ') unstaged.push(file);
      }
    }
  }

  let ahead = 0;
  let behind = 0;
  if (branch && branch !== 'HEAD') {
    const ab = runGit(['rev-list', '--left-right', '--count', `origin/${branch}...HEAD`], root);
    if (ab.ok && ab.stdout) {
      const [b, a] = ab.stdout.split(/\s+/).map(Number);
      behind = Number.isFinite(b) ? b! : 0;
      ahead = Number.isFinite(a) ? a! : 0;
    }
  }

  const tagRes = runGit(['tag', '--sort=-v:refname'], root);
  const localTags = tagRes.ok && tagRes.stdout ? tagRes.stdout.split(/\r?\n/).filter(Boolean) : [];

  let packageVersion: string | null = null;
  const pkgPath = path.join(root, 'package.json');
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: string };
      packageVersion = pkg.version ?? null;
    } catch {
      packageVersion = null;
    }
  }

  return {
    isGitRepo: true,
    root,
    remoteName,
    remoteUrl,
    owner,
    repo,
    isOfficialHostQubixConnect,
    branch,
    defaultBranch,
    commitSha,
    shortSha,
    clean: staged.length === 0 && unstaged.length === 0 && untracked.length === 0,
    staged,
    unstaged,
    untracked,
    ahead,
    behind,
    localTags,
    remoteTags: [],
    packageVersion,
    ghCliInstalled: ghAuth.installed,
    ghAuthenticated: ghAuth.authenticated,
    ghUser: ghAuth.user,
  };
}

export function fetchRemoteTags(repoPath: string = process.cwd()): string[] {
  const res = runGit(['ls-remote', '--tags', '--refs', 'origin'], repoPath);
  if (!res.ok || !res.stdout) return [];
  return res.stdout
    .split(/\r?\n/)
    .map((line) => line.split(/\t/)[1]?.replace(/^refs\/tags\//, '') ?? '')
    .filter(Boolean);
}

export function fastForwardSync(repoPath: string = process.cwd()): { ok: boolean; message: string } {
  const info = discoverGitRepository(repoPath);
  if (!info.isGitRepo || !info.root) {
    return { ok: false, message: 'Not a Git repository.' };
  }
  if (!info.clean) {
    return { ok: false, message: 'Working tree is not clean. Commit or stash changes before syncing.' };
  }
  const fetchRes = runGit(['fetch', '--tags', info.remoteName], info.root);
  if (!fetchRes.ok) {
    return { ok: false, message: `git fetch failed: ${fetchRes.stderr}` };
  }
  const pullRes = runGit(['pull', '--ff-only', info.remoteName, info.branch || info.defaultBranch], info.root);
  if (!pullRes.ok) {
    return { ok: false, message: `Fast-forward pull failed: ${pullRes.stderr}` };
  }
  return { ok: true, message: pullRes.stdout || 'Already up to date.' };
}

export function listGitHubReleases(repo = 'hostqubix/connect'): {
  ok: boolean;
  releases: Array<{ tagName: string; name: string; isDraft: boolean; isPrerelease: boolean; publishedAt: string }>;
  error?: string;
} {
  if (!commandExists('gh')) {
    return { ok: false, releases: [], error: 'GitHub CLI (gh) is not installed.' };
  }
  const res = spawnSync(
    'gh',
    ['release', 'list', '--repo', repo, '--limit', '20', '--json', 'tagName,name,isDraft,isPrerelease,publishedAt'],
    { encoding: 'utf8', timeout: 10_000, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  if (res.status !== 0) {
    return { ok: false, releases: [], error: (res.stderr || res.stdout || 'gh release list failed').trim() };
  }
  try {
    return { ok: true, releases: JSON.parse(res.stdout || '[]') };
  } catch (err) {
    return { ok: false, releases: [], error: (err as Error).message };
  }
}

export function runGitHubDoctor(repoPath: string = process.cwd()): Array<{
  check: string;
  status: 'PASS' | 'WARNING' | 'ERROR' | 'SKIPPED';
  message: string;
}> {
  const info = discoverGitRepository(repoPath);
  const gh = checkGitHubCliAuth();
  const checks: Array<{ check: string; status: 'PASS' | 'WARNING' | 'ERROR' | 'SKIPPED'; message: string }> = [
    {
      check: 'git-binary',
      status: commandExists('git') ? 'PASS' : 'ERROR',
      message: commandExists('git') ? 'Git executable found.' : 'Git is not installed.',
    },
    {
      check: 'repository',
      status: info.isGitRepo ? 'PASS' : 'ERROR',
      message: info.isGitRepo ? `Detected repository root: ${info.root}` : 'Current directory is not a Git repository.',
    },
    {
      check: 'remote-identity',
      status: info.isOfficialHostQubixConnect ? 'PASS' : info.remoteUrl ? 'WARNING' : 'ERROR',
      message: info.isOfficialHostQubixConnect
        ? 'Verified official remote hostqubix/connect.'
        : info.remoteUrl
          ? `Remote is ${info.owner}/${info.repo} (expected hostqubix/connect).`
          : 'No origin remote configured.',
    },
    {
      check: 'working-tree',
      status: info.clean ? 'PASS' : 'WARNING',
      message: info.clean
        ? 'Working tree is clean.'
        : `${info.staged.length} staged, ${info.unstaged.length} unstaged, ${info.untracked.length} untracked file(s).`,
    },
    {
      check: 'gh-cli',
      status: gh.installed ? 'PASS' : 'WARNING',
      message: gh.installed ? 'GitHub CLI (gh) installed.' : 'GitHub CLI (gh) not installed (optional for read-only git ops).',
    },
    {
      check: 'gh-auth',
      status: gh.installed ? (gh.authenticated ? 'PASS' : 'WARNING') : 'SKIPPED',
      message: gh.installed
        ? gh.authenticated
          ? `Authenticated as ${gh.user || 'GitHub user'}.`
          : 'GitHub CLI is not authenticated. Run `connect github auth`.'
        : 'Skipped because gh CLI is not installed.',
    },
  ];
  return checks;
}
