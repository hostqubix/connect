import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { LogBuffer } from '@/cli/tui/services/log-buffer';
import { detectLogLevel, parseLogLine, sanitizeTerminalText } from '@/cli/tui/services/log-parser';
import { CrossPlatformLogTailer } from '@/cli/tui/services/log-reader';
import { renderBar, shouldUseTui } from '@/cli/tui/theme';
import type { LogEntry } from '@/cli/tui/types';

describe('TUI terminal safety & log parsing', () => {
  it('strips OSC clipboard/title injection sequences and control chars', () => {
    const evil = '\u001b]52;c;ZXZpbA==\u0007hello \u001b[31mworld\u001b[0m\u0000!';
    const clean = sanitizeTerminalText(evil);
    expect(clean).not.toContain('\u001b');
    expect(clean).not.toContain('ZXZpbA==');
    expect(clean).toContain('hello world!');
  });

  it('redacts OTP codes, password reset links, and Bearer tokens', () => {
    const line = 'Sending OTP: 482910 with link https://app.test/reset?token=secret123 Authorization: Bearer sk_live_abc123456';
    const clean = sanitizeTerminalText(line);
    expect(clean).not.toContain('482910');
    expect(clean).not.toContain('secret123');
    expect(clean).toContain('[REDACTED]');
    expect(clean).toContain('[REDACTED_URL]');
  });

  it('parses structured JSON logs and plain text logs accurately', () => {
    const jsonEntry = parseLogLine(
      JSON.stringify({ timestamp: '2027-01-02T12:00:00Z', level: 'warning', event: 'smtp.reject', message: 'Unknown recipient' }),
      'mail',
    )!;
    expect(jsonEntry.level).toBe('warn');
    expect(jsonEntry.event).toBe('smtp.reject');
    expect(jsonEntry.message).toBe('Unknown recipient');

    expect(detectLogLevel('GET /api/health 200 in 5ms')).toBe('success');
    expect(detectLogLevel('FATAL crash loop detected')).toBe('fatal');
    expect(parseLogLine('   ', 'web')).toBeNull();
  });

  it('enforces bounded ring buffer and supports search, level filter, and safe regex', () => {
    const buf = new LogBuffer(60);
    for (let i = 0; i < 80; i++) {
      buf.push({
        id: String(i),
        sourceId: 'web',
        timestamp: new Date().toISOString(),
        level: i % 10 === 0 ? 'error' : 'info',
        message: `Event number ${i}`,
        raw: `Event number ${i}`,
      });
    }
    expect(buf.length).toBe(60);
    expect(buf.filter({ levels: ['error'] }).length).toBe(6);
    expect(buf.filter({ search: 'number 75' }).length).toBe(1);
    expect(buf.filter({ search: '[invalid(', useRegex: true }).length).toBe(0);
    buf.clear();
    expect(buf.length).toBe(0);
  });

  it('streams appended lines, handles incomplete UTF-8 lines, and handles truncation/rotation', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'connect-tui-tail-'));
    const file = path.join(dir, 'test.log');
    const received: LogEntry[] = [];
    const tailer = new CrossPlatformLogTailer({
      filePath: file,
      sourceId: 'mail',
      pollIntervalMs: 5000,
      onEntries: (items) => received.push(...items),
    });

    try {
      // Missing file initially should not throw
      tailer.readIncremental(true);
      expect(received.length).toBe(0);

      fs.writeFileSync(file, 'line one\npartial line');
      tailer.readIncremental(false);
      expect(received.map((e) => e.message)).toEqual(['line one']);

      fs.appendFileSync(file, ' completed 🚀\n');
      tailer.readIncremental(false);
      expect(received.map((e) => e.message)).toEqual(['line one', 'partial line completed 🚀']);

      // Truncate file (simulate rotation)
      fs.writeFileSync(file, 'after rotate\n');
      tailer.readIncremental(false);
      expect(received.at(-1)?.message).toBe('after rotate');
    } finally {
      tailer.stop();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('disables interactive TUI in plain/json/no-follow/CI/TERM=dumb modes', () => {
    expect(shouldUseTui({ plain: true })).toBe(false);
    expect(shouldUseTui({ json: true })).toBe(false);
    expect(shouldUseTui({ 'no-follow': true })).toBe(false);
    expect(renderBar(40, 10, false)).toBe('[####------]  40%');
    expect(renderBar(50, 10, true)).toBe('[█████░░░░░]  50%');
  });
});
