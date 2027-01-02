import type { LogEntry, LogLevel } from '../types';

export interface LogFilterOptions {
  search?: string;
  caseSensitive?: boolean;
  useRegex?: boolean;
  levels?: LogLevel[];
  sourceId?: string;
}

/**
 * Bounded in-memory ring buffer preventing unbounded heap growth under high
 * log volume. Clearing the buffer never deletes persistent log files.
 */
export class LogBuffer {
  private entries: LogEntry[] = [];
  private readonly maxLines: number;

  constructor(maxLines = 1000) {
    this.maxLines = Math.max(50, maxLines);
  }

  push(entry: LogEntry): void {
    this.entries.push(entry);
    if (this.entries.length > this.maxLines) {
      this.entries.splice(0, this.entries.length - this.maxLines);
    }
  }

  pushMany(items: LogEntry[]): void {
    for (const item of items) this.entries.push(item);
    if (this.entries.length > this.maxLines) {
      this.entries.splice(0, this.entries.length - this.maxLines);
    }
  }

  getAll(): LogEntry[] {
    return this.entries;
  }

  get length(): number {
    return this.entries.length;
  }

  clear(): void {
    this.entries = [];
  }

  filter(opts: LogFilterOptions): LogEntry[] {
    const query = opts.search?.trim() || '';
    const levelSet = opts.levels && opts.levels.length > 0 ? new Set(opts.levels) : null;

    let regex: RegExp | null = null;
    if (query && opts.useRegex && query.length <= 120) {
      try {
        regex = new RegExp(query, opts.caseSensitive ? '' : 'i');
      } catch {
        regex = null;
      }
    }
    const needle = query && !opts.caseSensitive ? query.toLowerCase() : query;

    return this.entries.filter((entry) => {
      if (opts.sourceId && entry.sourceId !== opts.sourceId) return false;
      if (levelSet && !levelSet.has(entry.level)) return false;
      if (!query) return true;
      const hay = `${entry.message} ${entry.event ?? ''} ${entry.sourceId}`;
      if (regex) return regex.test(hay);
      const normalized = opts.caseSensitive ? hay : hay.toLowerCase();
      return normalized.includes(needle);
    });
  }

  countErrors(): number {
    let count = 0;
    for (const e of this.entries) {
      if (e.level === 'error' || e.level === 'fatal') count++;
    }
    return count;
  }
}
