import { spawnSync } from 'node:child_process';
import { commandExists } from '@/server/platforms';

function runDocker(args: string[]): { ok: boolean; stdout: string; stderr: string } {
  if (!commandExists('docker')) {
    return { ok: false, stdout: '', stderr: 'Docker CLI is not installed on this system (Docker is optional).' };
  }
  const res = spawnSync('docker', args, {
    encoding: 'utf8',
    timeout: 15_000,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return { ok: res.status === 0, stdout: (res.stdout || '').trim(), stderr: (res.stderr || '').trim() };
}

export function getDockerStatus(): { installed: boolean; running: boolean; version: string | null; message: string } {
  if (!commandExists('docker')) {
    return {
      installed: false,
      running: false,
      version: null,
      message: 'Docker is not installed (optional dependency).',
    };
  }
  const ver = runDocker(['version', '--format', '{{.Server.Version}}']);
  if (!ver.ok) {
    return {
      installed: true,
      running: false,
      version: null,
      message: ver.stderr || 'Docker daemon is not running.',
    };
  }
  return {
    installed: true,
    running: true,
    version: ver.stdout || null,
    message: `Docker daemon running (v${ver.stdout}).`,
  };
}

export function listDockerContainers(all = true) {
  const args = ['ps', ...(all ? ['-a'] : []), '--format', '{{json .}}'];
  const r = runDocker(args);
  if (!r.ok) return { ok: false, containers: [], error: r.stderr };
  const containers = r.stdout
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      try {
        return JSON.parse(line) as Record<string, unknown>;
      } catch {
        return null;
      }
    })
    .filter(Boolean);
  return { ok: true, containers };
}

export function listDockerImages() {
  const r = runDocker(['images', '--format', '{{json .}}']);
  if (!r.ok) return { ok: false, images: [], error: r.stderr };
  return {
    ok: true,
    images: r.stdout
      .split(/\r?\n/)
      .filter(Boolean)
      .map((l) => JSON.parse(l) as Record<string, unknown>),
  };
}

export function listDockerVolumes() {
  const r = runDocker(['volume', 'ls', '--format', '{{json .}}']);
  if (!r.ok) return { ok: false, volumes: [], error: r.stderr };
  return {
    ok: true,
    volumes: r.stdout
      .split(/\r?\n/)
      .filter(Boolean)
      .map((l) => JSON.parse(l) as Record<string, unknown>),
  };
}

export function listDockerNetworks() {
  const r = runDocker(['network', 'ls', '--format', '{{json .}}']);
  if (!r.ok) return { ok: false, networks: [], error: r.stderr };
  return {
    ok: true,
    networks: r.stdout
      .split(/\r?\n/)
      .filter(Boolean)
      .map((l) => JSON.parse(l) as Record<string, unknown>),
  };
}

export function dockerContainerAction(action: 'start' | 'stop' | 'restart', containerId: string) {
  if (!/^[a-zA-Z0-9_.-]+$/.test(containerId)) {
    return { ok: false, message: 'Invalid container identifier.' };
  }
  const r = runDocker([action, containerId]);
  return { ok: r.ok, message: r.ok ? `Container ${containerId} ${action}ed.` : r.stderr };
}

export function dockerContainerLogs(containerId: string, tail = 100) {
  if (!/^[a-zA-Z0-9_.-]+$/.test(containerId)) {
    return { ok: false, logs: '', error: 'Invalid container identifier.' };
  }
  const r = runDocker(['logs', '--tail', String(Math.min(1000, Math.max(1, tail))), containerId]);
  return { ok: r.ok, logs: r.stdout || r.stderr, error: r.ok ? undefined : r.stderr };
}

export function dockerComposeAction(action: 'up' | 'down' | 'ps' | 'logs', filePath?: string) {
  const args = ['compose'];
  if (filePath) args.push('-f', filePath);
  if (action === 'up') args.push('up', '-d');
  else if (action === 'down') args.push('down');
  else if (action === 'ps') args.push('ps');
  else args.push('logs', '--tail', '100');
  const r = runDocker(args);
  return { ok: r.ok, output: r.stdout || r.stderr };
}
