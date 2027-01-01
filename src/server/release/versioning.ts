/**
 * Custom Decimal Rollover Versioning Engine for HostQubix Connect.
 *
 * Rules:
 * - MAJOR.MINOR.PATCH (no leading zeros, valid SemVer syntax)
 * - MAJOR: non-negative integer
 * - MINOR: 0..9
 * - PATCH: 0..9
 * - Automatic rollover: 1.0.9 -> 1.1.0, 1.9.9 -> 2.0.0, 9.9.9 -> 10.0.0
 * - Prereleases: 1.3.0-alpha.1 -> 1.3.0-alpha.2 -> 1.3.0-beta.1 -> 1.3.0-rc.1 -> 1.3.0
 *   (prerelease counters may exceed 9)
 *
 * Note: Decimal rollover does not necessarily imply a breaking change despite a major-number increment.
 */

export type ReleaseChannel = 'stable' | 'alpha' | 'beta' | 'rc';
export type BumpType = 'auto' | 'patch' | 'minor' | 'major';

export interface ParsedVersion {
  major: number;
  minor: number;
  patch: number;
  prerelease: {
    channel: Exclude<ReleaseChannel, 'stable'>;
    number: number;
  } | null;
  raw: string;
}

const STRICT_VERSION_RE =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(alpha|beta|rc)\.([1-9]\d*))?$/;

const CHANNEL_ORDER: Record<Exclude<ReleaseChannel, 'stable'>, number> = {
  alpha: 1,
  beta: 2,
  rc: 3,
};

export function parseVersion(input: string): ParsedVersion {
  const cleaned = input.trim().replace(/^v/, '');
  const match = cleaned.match(STRICT_VERSION_RE);
  if (!match) {
    throw new Error(
      `Invalid version "${input}". Expected MAJOR.MINOR.PATCH or MAJOR.MINOR.PATCH-(alpha|beta|rc).N with no leading zeros.`,
    );
  }
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  const preChannel = match[4] as Exclude<ReleaseChannel, 'stable'> | undefined;
  const preNum = match[5] ? Number(match[5]) : null;

  return {
    major,
    minor,
    patch,
    prerelease: preChannel && preNum !== null ? { channel: preChannel, number: preNum } : null,
    raw: cleaned,
  };
}

export function isDecimalRolloverCompliant(input: string, maxMinor = 9, maxPatch = 9): boolean {
  try {
    const v = parseVersion(input);
    return v.minor >= 0 && v.minor <= maxMinor && v.patch >= 0 && v.patch <= maxPatch;
  } catch {
    return false;
  }
}

export function formatVersion(v: Pick<ParsedVersion, 'major' | 'minor' | 'patch' | 'prerelease'>): string {
  const core = `${v.major}.${v.minor}.${v.patch}`;
  if (!v.prerelease) return core;
  return `${core}-${v.prerelease.channel}.${v.prerelease.number}`;
}

/**
 * Compares two valid versions using SemVer precedence.
 * Returns -1 if a < b, 0 if a === b, 1 if a > b.
 */
export function compareVersions(a: string, b: string): -1 | 0 | 1 {
  const va = parseVersion(a);
  const vb = parseVersion(b);

  if (va.major !== vb.major) return va.major < vb.major ? -1 : 1;
  if (va.minor !== vb.minor) return va.minor < vb.minor ? -1 : 1;
  if (va.patch !== vb.patch) return va.patch < vb.patch ? -1 : 1;

  if (!va.prerelease && !vb.prerelease) return 0;
  if (!va.prerelease && vb.prerelease) return 1; // stable > prerelease
  if (va.prerelease && !vb.prerelease) return -1;

  const pa = va.prerelease!;
  const pb = vb.prerelease!;
  if (pa.channel !== pb.channel) {
    return CHANNEL_ORDER[pa.channel] < CHANNEL_ORDER[pb.channel] ? -1 : 1;
  }
  if (pa.number !== pb.number) return pa.number < pb.number ? -1 : 1;
  return 0;
}

/**
 * Computes the next core decimal rollover version.
 */
export function bumpDecimalRollover(
  current: string,
  bump: BumpType = 'auto',
  maxMinor = 9,
  maxPatch = 9,
): string {
  const v = parseVersion(current);
  let { major, minor, patch } = v;

  if (bump === 'major') {
    major += 1;
    minor = 0;
    patch = 0;
  } else if (bump === 'minor') {
    minor += 1;
    patch = 0;
    if (minor > maxMinor) {
      minor = 0;
      major += 1;
    }
  } else {
    // 'auto' or 'patch'
    patch += 1;
    if (patch > maxPatch) {
      patch = 0;
      minor += 1;
      if (minor > maxMinor) {
        minor = 0;
        major += 1;
      }
    }
  }

  return `${major}.${minor}.${patch}`;
}

/**
 * Calculates the next release version given channel, bump type, or explicit version.
 */
export function calculateNextVersion(options: {
  currentVersion: string;
  channel?: ReleaseChannel;
  bump?: BumpType;
  explicitVersion?: string;
  maxMinor?: number;
  maxPatch?: number;
}): {
  currentVersion: string;
  nextVersion: string;
  channel: ReleaseChannel;
  distTag: 'latest' | 'alpha' | 'beta' | 'rc';
  tag: string;
} {
  const maxMinor = options.maxMinor ?? 9;
  const maxPatch = options.maxPatch ?? 9;
  const current = parseVersion(options.currentVersion);
  const channel: ReleaseChannel = options.channel ?? 'stable';

  let nextVersion: string;

  if (options.explicitVersion) {
    const exp = parseVersion(options.explicitVersion);
    if (!exp.prerelease && (exp.minor > maxMinor || exp.patch > maxPatch)) {
      throw new Error(
        `Explicit version "${options.explicitVersion}" violates decimal rollover bounds (minor <= ${maxMinor}, patch <= ${maxPatch}).`,
      );
    }
    if (compareVersions(exp.raw, current.raw) <= 0) {
      throw new Error(
        `Explicit version "${exp.raw}" must be greater than current version "${current.raw}" (downgrades are prevented).`,
      );
    }
    nextVersion = exp.raw;
  } else if (channel === 'stable') {
    if (current.prerelease && (!options.bump || options.bump === 'auto')) {
      // Promote prerelease to its matching stable core version
      nextVersion = `${current.major}.${current.minor}.${current.patch}`;
    } else {
      nextVersion = bumpDecimalRollover(current.raw, options.bump ?? 'auto', maxMinor, maxPatch);
    }
  } else {
    // Prerelease channel: alpha | beta | rc
    if (current.prerelease) {
      if (current.prerelease.channel === channel) {
        nextVersion = formatVersion({
          major: current.major,
          minor: current.minor,
          patch: current.patch,
          prerelease: { channel, number: current.prerelease.number + 1 },
        });
      } else if (CHANNEL_ORDER[channel] > CHANNEL_ORDER[current.prerelease.channel]) {
        nextVersion = formatVersion({
          major: current.major,
          minor: current.minor,
          patch: current.patch,
          prerelease: { channel, number: 1 },
        });
      } else {
        throw new Error(
          `Cannot move backwards from prerelease channel "${current.prerelease.channel}" to "${channel}" on version ${current.major}.${current.minor}.${current.patch}.`,
        );
      }
    } else {
      const nextCore = bumpDecimalRollover(current.raw, options.bump ?? 'auto', maxMinor, maxPatch);
      nextVersion = `${nextCore}-${channel}.1`;
    }
  }

  const parsedNext = parseVersion(nextVersion);
  const resolvedChannel: ReleaseChannel = parsedNext.prerelease ? parsedNext.prerelease.channel : 'stable';
  const distTag = resolvedChannel === 'stable' ? 'latest' : resolvedChannel;

  return {
    currentVersion: current.raw,
    nextVersion,
    channel: resolvedChannel,
    distTag,
    tag: `v${nextVersion}`,
  };
}

export interface VersionSourceReport {
  source: string;
  version: string | null;
  status: 'match' | 'mismatch' | 'missing';
  note?: string;
}

export function reconcileVersions(
  canonicalVersion: string,
  sources: Array<{ source: string; version: string | null; note?: string }>,
): {
  canonicalVersion: string;
  consistent: boolean;
  mismatches: VersionSourceReport[];
  reports: VersionSourceReport[];
} {
  const reports: VersionSourceReport[] = sources.map((s) => {
    if (!s.version) {
      return { source: s.source, version: null, status: 'missing', note: s.note };
    }
    const clean = s.version.trim().replace(/^v/, '');
    const status = clean === canonicalVersion.trim().replace(/^v/, '') ? 'match' : 'mismatch';
    return { source: s.source, version: clean, status, note: s.note };
  });

  const mismatches = reports.filter((r) => r.status === 'mismatch');
  return {
    canonicalVersion: canonicalVersion.trim().replace(/^v/, ''),
    consistent: mismatches.length === 0,
    mismatches,
    reports,
  };
}
