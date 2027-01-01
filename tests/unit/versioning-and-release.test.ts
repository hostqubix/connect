import { describe, expect, it } from 'vitest';
import {
  bumpDecimalRollover,
  calculateNextVersion,
  compareVersions,
  isDecimalRolloverCompliant,
  parseVersion,
  reconcileVersions,
} from '@/server/release/versioning';
import { parseGitHubRemote } from '@/server/github/manager';

describe('Custom Decimal Rollover Versioning', () => {
  it('rolls over patch and minor strictly at 9', () => {
    expect(bumpDecimalRollover('1.0.0')).toBe('1.0.1');
    expect(bumpDecimalRollover('1.0.8')).toBe('1.0.9');
    expect(bumpDecimalRollover('1.0.9')).toBe('1.1.0');
    expect(bumpDecimalRollover('1.1.9')).toBe('1.2.0');
    expect(bumpDecimalRollover('1.8.9')).toBe('1.9.0');
    expect(bumpDecimalRollover('1.9.8')).toBe('1.9.9');
    expect(bumpDecimalRollover('1.9.9')).toBe('2.0.0');
    expect(bumpDecimalRollover('2.0.9')).toBe('2.1.0');
    expect(bumpDecimalRollover('2.9.9')).toBe('3.0.0');
    expect(bumpDecimalRollover('9.9.9')).toBe('10.0.0');
  });

  it('handles explicit minor and major bumps with rollover', () => {
    expect(bumpDecimalRollover('1.4.3', 'minor')).toBe('1.5.0');
    expect(bumpDecimalRollover('1.9.3', 'minor')).toBe('2.0.0');
    expect(bumpDecimalRollover('1.4.3', 'major')).toBe('2.0.0');
  });

  it('rejects non-compliant versions and leading zeros', () => {
    expect(isDecimalRolloverCompliant('1.0.10')).toBe(false);
    expect(isDecimalRolloverCompliant('1.10.0')).toBe(false);
    expect(isDecimalRolloverCompliant('2.4.15')).toBe(false);
    expect(() => parseVersion('01.0.0')).toThrow();
    expect(() => parseVersion('1.0')).toThrow();
  });

  it('supports prerelease channels with counters exceeding 9', () => {
    expect(calculateNextVersion({ currentVersion: '1.2.9', channel: 'alpha' })).toMatchObject({
      nextVersion: '1.3.0-alpha.1',
      distTag: 'alpha',
      tag: 'v1.3.0-alpha.1',
    });
    expect(calculateNextVersion({ currentVersion: '1.3.0-alpha.9', channel: 'alpha' })).toMatchObject({
      nextVersion: '1.3.0-alpha.10',
      distTag: 'alpha',
    });
    expect(calculateNextVersion({ currentVersion: '1.3.0-alpha.10', channel: 'beta' })).toMatchObject({
      nextVersion: '1.3.0-beta.1',
      distTag: 'beta',
    });
    expect(calculateNextVersion({ currentVersion: '1.3.0-beta.2', channel: 'rc' })).toMatchObject({
      nextVersion: '1.3.0-rc.1',
      distTag: 'rc',
    });
    expect(calculateNextVersion({ currentVersion: '1.3.0-rc.1', channel: 'stable' })).toMatchObject({
      nextVersion: '1.3.0',
      distTag: 'latest',
    });
  });

  it('prevents downgrades and compares SemVer precedence correctly', () => {
    expect(compareVersions('1.3.0-alpha.2', '1.3.0-alpha.10')).toBe(-1);
    expect(compareVersions('1.3.0-rc.1', '1.3.0')).toBe(-1);
    expect(compareVersions('1.9.9', '2.0.0')).toBe(-1);
    expect(() =>
      calculateNextVersion({ currentVersion: '1.4.0', explicitVersion: '1.3.0' }),
    ).toThrow(/downgrade/i);
  });

  it('reconciles versions across sources and flags mismatches', () => {
    const r = reconcileVersions('1.4.0', [
      { source: 'package.json', version: '1.4.0' },
      { source: 'constants.ts', version: '1.4.0' },
      { source: 'tag', version: 'v1.3.0' },
    ]);
    expect(r.consistent).toBe(false);
    expect(r.mismatches).toHaveLength(1);
    expect(r.mismatches[0]?.source).toBe('tag');
  });

  it('parses GitHub SSH and HTTPS remote URLs', () => {
    expect(parseGitHubRemote('git@github.com:hostqubix/connect.git')).toEqual({
      owner: 'hostqubix',
      repo: 'connect',
    });
    expect(parseGitHubRemote('https://github.com/hostqubix/connect.git')).toEqual({
      owner: 'hostqubix',
      repo: 'connect',
    });
  });
});
