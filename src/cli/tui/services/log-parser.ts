import crypto from 'node:crypto';
import stripAnsi from 'strip-ansi';
import { redactStringSecrets } from '@/server/security/redaction';
import type { LogEntry, LogLevel } from '../types';

// Strip OSC sequences (clipboard/title injection), DCS/APC/PM, and unsafe control chars
const OSC_RE = /\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g;
const CTRL_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
const OTP_RE = /\b(otp|code|token|pin)([\s:=]+)(\d{4,8})\b/gi;
const RESET_URL_RE = /(https?:\/\/[^\s"'<>]*(?:reset|verify|token|magic)[^\s"'<>]*)/gi;

export function sanitizeTerminalText(raw: string): string {
  const withoutOsc = raw.replace(OSC_RE, '');
  const plain = stripAnsi(withoutOsc);
  const cleaned = plain.replace(CTRL_RE, '').replace(/\r/g, '');
  const redacted = redactStringSecrets(cleaned)
    .replace(OTP_RE, '$1$2[REDACTED]')
    .replace(RESET_URL_RE, '[REDACTED_URL]');
  return redacted;
}

export function detectLogLevel(text: string): LogLevel {
  const upper = text.toUpperCase();
  if (upper.includes('FATAL') || upper.includes('CRITICAL')) return 'fatal';
  if (upper.includes('ERROR') || upper.includes('EXCEPTION') || upper.includes('⨯') || /\s5\d{2}\s/.test(text)) return 'error';
  if (upper.includes('WARN') || upper.includes('WARNING') || /\s4\d{2}\s/.test(text)) return 'warn';
  if (upper.includes('SUCCESS') || upper.includes('✓ READY') || upper.includes('DONE') || upper.includes('200 IN')) return 'success';
  if (upper.includes('DEBUG')) return 'debug';
  if (upper.includes('TRACE')) return 'trace';
  return 'info';
}

export function formatShortTime(isoOrRaw: string): string {
  const d = new Date(isoOrRaw);
  if (Number.isNaN(d.getTime())) {
    const now = new Date();
    return now.toTimeString().slice(0, 8);
  }
  return d.toTimeString().slice(0, 8);
}

export function parseLogLine(rawLine: string, sourceId: string): LogEntry | null {
  const sanitized = sanitizeTerminalText(rawLine).trimEnd();
  if (!sanitized.trim()) return null;

  const trimmed = sanitized.trim();
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const obj = JSON.parse(trimmed) as {
        timestamp?: string;
        ts?: string;
        time?: string;
        level?: string;
        severity?: string;
        event?: string;
        message?: string;
        msg?: string;
        metadata?: Record<string, unknown>;
      };
      const lvlRaw = String(obj.level || obj.severity || 'info').toLowerCase();
      const level: LogLevel =
        lvlRaw === 'fatal' || lvlRaw === 'error' || lvlRaw === 'warn' || lvlRaw === 'warning' || lvlRaw === 'success' || lvlRaw === 'debug' || lvlRaw === 'trace'
          ? (lvlRaw === 'warning' ? 'warn' : lvlRaw)
          : detectLogLevel(obj.message || obj.msg || '');
      const timestamp = obj.timestamp || obj.ts || obj.time || new Date().toISOString();
      const message = sanitizeTerminalText(String(obj.message || obj.msg || trimmed));
      return {
        id: crypto.randomUUID().slice(0, 12),
        sourceId,
        timestamp,
        level,
        event: obj.event,
        message,
        raw: sanitized,
        metadata: obj.metadata,
      };
    } catch {
      // fall through to plain text parser
    }
  }

  return {
    id: crypto.randomUUID().slice(0, 12),
    sourceId,
    timestamp: new Date().toISOString(),
    level: detectLogLevel(trimmed),
    message: sanitized,
    raw: sanitized,
  };
}
