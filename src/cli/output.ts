import readline from 'node:readline/promises';

export interface ParsedArgs {
  positionals: string[];
  flags: Record<string, string | boolean>;
}

export function parseArgv(argv: string[]): ParsedArgs {
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]!;
    if (token === '--') {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (token.startsWith('--')) {
      const eq = token.indexOf('=');
      if (eq !== -1) {
        flags[token.slice(2, eq)] = token.slice(eq + 1);
      } else {
        const key = token.slice(2);
        const next = argv[i + 1];
        if (next && !next.startsWith('-')) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else if (token.startsWith('-') && token.length === 2) {
      const short = token[1]!;
      const map: Record<string, string> = {
        h: 'help',
        v: 'version',
        q: 'quiet',
        y: 'yes',
        f: 'follow',
      };
      flags[map[short] || short] = true;
    } else {
      positionals.push(token);
    }
  }

  return { positionals, flags };
}

export function isJsonMode(flags: Record<string, string | boolean>): boolean {
  return Boolean(flags.json);
}

export function printOutput(data: unknown, humanText: string, flags: Record<string, string | boolean>): void {
  if (isJsonMode(flags)) {
    process.stdout.write(`${JSON.stringify(data, null, 2)}\n`);
    return;
  }
  if (flags.quiet) return;
  process.stdout.write(`${humanText}\n`);
}

export async function confirmAction(prompt: string, skipConfirm: boolean): Promise<boolean> {
  if (skipConfirm) return true;
  if (!process.stdin.isTTY) return false;
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    const ans = await rl.question(`${prompt} [y/N]: `);
    return ['y', 'yes'].includes(ans.trim().toLowerCase());
  } finally {
    rl.close();
  }
}

export function statusTag(status: string): string {
  const s = status.toUpperCase();
  if (s === 'PASS' || s === 'OK' || s === 'RUNNING' || s === 'COMPLETED') return `[${s}]`;
  if (s === 'WARNING' || s === 'WARN' || s === 'PENDING') return `[${s}]`;
  if (s === 'ERROR' || s === 'FAIL' || s === 'FAILED' || s === 'CRASHED') return `[${s}]`;
  return `[${s}]`;
}
