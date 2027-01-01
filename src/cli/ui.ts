/**
 * Lightweight, zero-dependency CLI Design System for HostQubix Connect.
 *
 * Respects:
 * - NO_COLOR
 * - TERM=dumb
 * - CI
 * - --no-color flag
 * - Non-TTY piped/redirected output
 * - ASCII fallbacks when Unicode isn't reliably supported
 */

export interface UiContext {
  color: boolean;
  unicode: boolean;
  isTty: boolean;
}

export function createUiContext(flags: Record<string, string | boolean> = {}): UiContext {
  const isTty = Boolean(process.stdout.isTTY);
  const noColorFlag = Boolean(flags['no-color']) || Boolean(flags.json);
  const envNoColor =
    process.env.NO_COLOR !== undefined && process.env.NO_COLOR !== '';
  const isDumb = process.env.TERM === 'dumb';
  const color = isTty && !noColorFlag && !envNoColor && !isDumb;

  const isWinLegacy =
    process.platform === 'win32' &&
    !process.env.WT_SESSION &&
    !process.env.TERM_PROGRAM &&
    process.env.TERM !== 'xterm-256color';
  const unicode = !isDumb && !isWinLegacy;

  return { color, unicode, isTty };
}

function wrap(code: string, text: string, enabled: boolean): string {
  return enabled ? `\u001b[${code}m${text}\u001b[0m` : text;
}

export function createTheme(flags: Record<string, string | boolean> = {}) {
  const ctx = createUiContext(flags);
  const c = ctx.color;
  const u = ctx.unicode;

  const sym = {
    ok: u ? '✓' : '[OK]',
    warn: u ? '!' : '[WARN]',
    err: u ? '✗' : '[FAIL]',
    dot: u ? '●' : '*',
    ring: u ? '○' : 'o',
    arrow: u ? '›' : '>',
    dash: u ? '─' : '-',
  };

  return {
    ctx,
    sym,
    bold: (s: string) => wrap('1', s, c),
    dim: (s: string) => wrap('2', s, c),
    cyan: (s: string) => wrap('36', s, c),
    blue: (s: string) => wrap('34', s, c),
    green: (s: string) => wrap('32', s, c),
    yellow: (s: string) => wrap('33', s, c),
    red: (s: string) => wrap('31', s, c),
    okIcon: () => wrap('32', sym.ok, c),
    warnIcon: () => wrap('33', sym.warn, c),
    errIcon: () => wrap('31', sym.err, c),
    statusDot: (healthy: boolean) => wrap(healthy ? '32' : '31', sym.dot, c),
    banner: (version: string): string => {
      const title = 'HOSTQUBIX CONNECT';
      const subtitle = 'Local Development Control Center';
      const ver = `Version: ${version}`;
      const innerWidth = 42;
      const pad = (s: string) => ` ${s}${' '.repeat(Math.max(0, innerWidth - s.length - 1))}`;
      if (!u) {
        const line = '+' + '-'.repeat(innerWidth) + '+';
        return [line, `|${pad(title)}|`, `|${pad(subtitle)}|`, `|${pad(ver)}|`, line].join('\n');
      }
      const top = `╭${'─'.repeat(innerWidth)}╮`;
      const bot = `╰${'─'.repeat(innerWidth)}╯`;
      return [
        wrap('36', top, c),
        `${wrap('36', '│', c)}${wrap('1', pad(title), c)}${wrap('36', '│', c)}`,
        `${wrap('36', '│', c)}${wrap('2', pad(subtitle), c)}${wrap('36', '│', c)}`,
        `${wrap('36', '│', c)}${pad(ver)}${wrap('36', '│', c)}`,
        wrap('36', bot, c),
      ].join('\n');
    },
    section: (label: string): string => `\n${wrap('1', label, c)}\n`,
    kv: (key: string, value: string, width = 16): string =>
      `  ${wrap('2', key.padEnd(width), c)} ${value}`,
    table: (headers: string[], rows: string[][]): string => {
      const widths = headers.map((h, i) =>
        Math.max(h.length, ...rows.map((r) => (r[i] ?? '').length)),
      );
      const headerLine = headers.map((h, i) => h.padEnd(widths[i]!)).join('  ');
      const sepLine = widths.map((w) => sym.dash.repeat(w)).join(sym.dash.repeat(2));
      const body = rows.map((r) => r.map((cell, i) => (cell ?? '').padEnd(widths[i]!)).join('  '));
      return [`  ${wrap('1', headerLine, c)}`, `  ${wrap('2', sepLine, c)}`, ...body.map((b) => `  ${b}`)].join('\n');
    },
  };
}
