import fs from 'node:fs';
import { StringDecoder } from 'node:string_decoder';
import { parseLogLine } from './log-parser';
import type { LogEntry } from '../types';

export interface LogTailerOptions {
  filePath: string;
  sourceId: string;
  tailBytes?: number;
  pollIntervalMs?: number;
  onEntries: (entries: LogEntry[]) => void;
}

/**
 * Cross-platform Node.js file tailer (no `tail -f`).
 * Handles missing files, creation after startup, rotation, truncation,
 * incomplete trailing lines, and multi-byte UTF-8 boundaries safely.
 */
export class CrossPlatformLogTailer {
  private readonly filePath: string;
  private readonly sourceId: string;
  private readonly tailBytes: number;
  private readonly pollIntervalMs: number;
  private readonly onEntries: (entries: LogEntry[]) => void;

  private offset = 0;
  private inode: number | null = null;
  private remainder = '';
  private decoder = new StringDecoder('utf8');
  private timer: NodeJS.Timeout | null = null;
  private stopped = false;

  constructor(opts: LogTailerOptions) {
    this.filePath = opts.filePath;
    this.sourceId = opts.sourceId;
    this.tailBytes = opts.tailBytes ?? 64 * 1024;
    this.pollIntervalMs = opts.pollIntervalMs ?? 450;
    this.onEntries = opts.onEntries;
  }

  start(): void {
    this.stopped = false;
    this.readIncremental(true);
    this.timer = setInterval(() => {
      if (!this.stopped) this.readIncremental(false);
    }, this.pollIntervalMs);
    this.timer.unref();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  readIncremental(isInitial: boolean): void {
    let stat: fs.Stats;
    try {
      stat = fs.statSync(this.filePath);
    } catch {
      // File missing or temporarily rotated away; wait for next poll
      this.offset = 0;
      this.inode = null;
      return;
    }

    if (!stat.isFile()) return;

    // Detect rotation (inode change) or truncation (size shrunk)
    const rotated = (this.inode !== null && stat.ino !== this.inode) || stat.size < this.offset;
    if (rotated) {
      this.offset = 0;
      this.remainder = '';
      this.decoder = new StringDecoder('utf8');
    }
    this.inode = stat.ino;

    if (isInitial && stat.size > this.tailBytes) {
      this.offset = stat.size - this.tailBytes;
    }

    if (stat.size <= this.offset) return;

    const bytesToRead = Math.min(stat.size - this.offset, 128 * 1024);
    let fd: number | null = null;
    try {
      fd = fs.openSync(this.filePath, 'r');
      const buf = Buffer.allocUnsafe(bytesToRead);
      const read = fs.readSync(fd, buf, 0, bytesToRead, this.offset);
      if (read <= 0) return;
      this.offset += read;

      const chunk = this.decoder.write(buf.subarray(0, read));
      const combined = this.remainder + chunk;
      const lines = combined.split(/\r?\n/);

      // Preserve incomplete trailing line until newline arrives
      this.remainder = lines.pop() ?? '';

      // If starting mid-file on initial tail, discard partial first line
      if (isInitial && stat.size > this.tailBytes && lines.length > 0) {
        lines.shift();
      }

      const entries: LogEntry[] = [];
      for (const line of lines) {
        const parsed = parseLogLine(line, this.sourceId);
        if (parsed) entries.push(parsed);
      }
      if (entries.length > 0) {
        this.onEntries(entries);
      }
    } catch {
      // ignore transient read/permission errors
    } finally {
      if (fd !== null) {
        try {
          fs.closeSync(fd);
        } catch {
          // ignore
        }
      }
    }
  }
}

export function readHistoricalTail(filePath: string, sourceId: string, maxLines = 100): LogEntry[] {
  if (!fs.existsSync(filePath)) return [];
  try {
    const stat = fs.statSync(filePath);
    const readBytes = Math.min(stat.size, 256 * 1024);
    const start = Math.max(0, stat.size - readBytes);
    const fd = fs.openSync(filePath, 'r');
    try {
      const buf = Buffer.allocUnsafe(readBytes);
      const n = fs.readSync(fd, buf, 0, readBytes, start);
      const text = buf.subarray(0, n).toString('utf8');
      const lines = text.split(/\r?\n/);
      if (start > 0 && lines.length > 0) lines.shift();
      const out: LogEntry[] = [];
      for (const l of lines.slice(-maxLines)) {
        const e = parseLogLine(l, sourceId);
        if (e) out.push(e);
      }
      return out;
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return [];
  }
}
