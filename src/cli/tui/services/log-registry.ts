import { getAppPaths, resolveSafeChildPath } from '@/server/storage/paths';
import type { LogSourceDef, TuiScreenId } from '../types';

export const TUI_SCREENS: LogSourceDef[] = [
  { id: 'overview', key: '1', label: 'Overview', subtitle: 'Runtime summary & processes', color: 'cyan', fileNames: [] },
  { id: 'web', key: '2', label: 'Web', subtitle: 'Next.js dashboard (connect-web)', color: 'blueBright', fileNames: ['web.log', 'web-out.log', 'web-err.log'] },
  { id: 'worker', key: '3', label: 'Worker', subtitle: 'Queue & background jobs (connect-worker)', color: 'magenta', fileNames: ['worker.log', 'worker-out.log', 'worker-err.log'] },
  { id: 'gateway', key: '4', label: 'Gateway', subtitle: 'Reverse proxy (connect-gateway)', color: 'green', fileNames: ['gateway.log', 'gateway-out.log', 'gateway-err.log'] },
  { id: 'mail', key: '5', label: 'Mail / SMTP', subtitle: 'Local SMTP capture (connect-mail)', color: 'yellow', fileNames: ['mail.log', 'mail-out.log', 'mail-err.log'] },
  { id: 'cloudflare', key: '6', label: 'Cloudflare', subtitle: 'Tunnels & DNS activity', color: 'yellowBright', fileNames: ['cloudflared.log'] },
  { id: 'database', key: '7', label: 'Database', subtitle: 'SQLite health & storage', color: 'cyanBright', fileNames: [] },
  { id: 'system', key: '8', label: 'System', subtitle: 'CPU, memory & disk metrics', color: 'white', fileNames: ['supervisor-bootstrap.log', 'service-out.log', 'service-err.log'] },
  { id: 'errors', key: '9', label: 'Errors', subtitle: 'Aggregated warnings & errors', color: 'red', fileNames: [] },
  { id: 'diagnostics', key: '0', label: 'Diagnostics', subtitle: 'Connect doctor checks', color: 'greenBright', fileNames: [] },
];

export function resolveLogFilePaths(screenId: TuiScreenId, customDataDir?: string): string[] {
  const def = TUI_SCREENS.find((s) => s.id === screenId);
  if (!def || def.fileNames.length === 0) return [];
  const logsDir = getAppPaths(customDataDir).logsDir;
  const resolved: string[] = [];
  for (const name of def.fileNames) {
    try {
      resolved.push(resolveSafeChildPath(logsDir, name));
    } catch {
      // reject unsafe path
    }
  }
  return resolved;
}
