import type { LogLevel } from './types';

export function getLevelColor(level: LogLevel, noColor: boolean): string | undefined {
  if (noColor) return undefined;
  switch (level) {
    case 'fatal':
    case 'error':
      return 'red';
    case 'warn':
      return 'yellow';
    case 'success':
      return 'green';
    case 'debug':
    case 'trace':
      return 'gray';
    default:
      return 'blueBright';
  }
}

export function getLevelBadge(level: LogLevel): string {
  switch (level) {
    case 'fatal':
      return 'FATAL';
    case 'error':
      return 'ERROR';
    case 'warn':
      return 'WARN ';
    case 'success':
      return 'OK   ';
    case 'debug':
      return 'DEBUG';
    case 'trace':
      return 'TRACE';
    default:
      return 'INFO ';
  }
}

export function renderBar(percent: number, width = 20, unicode = true): string {
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  const filled = Math.round((clamped / 100) * width);
  const fullChar = unicode ? '█' : '#';
  const emptyChar = unicode ? '░' : '-';
  return `[${fullChar.repeat(filled)}${emptyChar.repeat(Math.max(0, width - filled))}] ${String(clamped).padStart(3)}%`;
}

export function shouldUseTui(flags: Record<string, string | boolean>): boolean {
  if (flags.plain || flags.json || flags['no-follow']) return false;
  if (process.env.CI === 'true' || process.env.CI === '1') return false;
  if (process.env.TERM === 'dumb') return false;
  return Boolean(process.stdin.isTTY && process.stdout.isTTY);
}

export function formatBytesCompact(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
