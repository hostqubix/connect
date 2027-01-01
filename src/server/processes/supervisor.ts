import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { eq } from 'drizzle-orm';
import { ensureDatabaseReady } from '@/server/database/migrate';
import {
  managedProcesses,
  projectEnvironmentVariables,
  projectProcessEvents,
  projectProcesses,
  projectProcessLogs,
  projects,
  projectServices,
} from '@/server/database/schema';
import { decryptSecret } from '@/server/encryption/service';
import { isPidAlive, terminatePidGracefully } from '@/server/platforms';
import { redactStringSecrets } from '@/server/security/redaction';
import { commandBinarySchema } from '@/server/security/validation';
import { getAppPaths } from '@/server/storage/paths';

function appendProjectLog(
  projectId: string,
  serviceId: string,
  stream: 'stdout' | 'stderr' | 'system',
  message: string,
): void {
  try {
    const { db } = ensureDatabaseReady();
    db.insert(projectProcessLogs)
      .values({
        id: crypto.randomUUID(),
        projectId,
        serviceId,
        stream,
        message: redactStringSecrets(message).slice(0, 8192),
      })
      .run();
  } catch {
    // non-fatal
  }
}

export function startProjectService(serviceId: string): { pid: number; processRecordId: string } {
  const { db } = ensureDatabaseReady();
  const svc = db.select().from(projectServices).where(eq(projectServices.id, serviceId)).get();
  if (!svc) throw new Error('Project service not found.');

  const proj = db.select().from(projects).where(eq(projects.id, svc.projectId)).get();
  if (!proj) throw new Error('Parent project not found.');

  commandBinarySchema.parse(svc.command);
  const args = JSON.parse(svc.argsJson || '[]') as string[];

  const existingProc = db
    .select()
    .from(projectProcesses)
    .where(eq(projectProcesses.serviceId, svc.id))
    .get();

  if (existingProc?.pid && isPidAlive(existingProc.pid)) {
    return { pid: existingProc.pid, processRecordId: existingProc.id };
  }

  // Build process environment including decrypted secret env vars
  const envRows = db
    .select()
    .from(projectEnvironmentVariables)
    .where(eq(projectEnvironmentVariables.projectId, proj.id))
    .all();

  const childEnv: NodeJS.ProcessEnv = { ...process.env };
  for (const ev of envRows) {
    if (ev.serviceId && ev.serviceId !== svc.id) continue;
    if (ev.isSecret && ev.valueEncrypted) {
      childEnv[ev.key] = decryptSecret(ev.valueEncrypted, {
        aad: `project_env:${proj.id}:${ev.key}`,
      });
    } else if (ev.valuePlain !== null) {
      childEnv[ev.key] = ev.valuePlain;
    }
  }

  const cwd = svc.workingDirectory || proj.directoryPath;
  const child = spawn(svc.command, args, {
    cwd,
    env: childEnv,
    detached: true,
    shell: false,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  if (!child.pid) {
    throw new Error(`Failed to start service "${svc.name}".`);
  }

  const now = new Date().toISOString();
  const procId = existingProc?.id ?? crypto.randomUUID();
  if (existingProc) {
    db.update(projectProcesses)
      .set({
        pid: child.pid,
        status: 'running',
        exitCode: null,
        startedAt: now,
        stoppedAt: null,
        lastError: null,
        restartCount: existingProc.restartCount + 1,
        updatedAt: now,
      })
      .where(eq(projectProcesses.id, procId))
      .run();
  } else {
    db.insert(projectProcesses)
      .values({
        id: procId,
        projectId: proj.id,
        serviceId: svc.id,
        pid: child.pid,
        status: 'running',
        startedAt: now,
        updatedAt: now,
      })
      .run();
  }

  db.insert(projectProcessEvents)
    .values({
      id: crypto.randomUUID(),
      projectProcessId: procId,
      eventType: 'start',
      message: `Started ${svc.command} (PID ${child.pid})`,
    })
    .run();
  appendProjectLog(proj.id, svc.id, 'system', `Started "${svc.name}" (PID ${child.pid})`);

  child.stdout?.on('data', (chunk: Buffer) => {
    const text = chunk.toString('utf8').trim();
    if (text) appendProjectLog(proj.id, svc.id, 'stdout', text);
  });

  child.stderr?.on('data', (chunk: Buffer) => {
    const text = chunk.toString('utf8').trim();
    if (text) appendProjectLog(proj.id, svc.id, 'stderr', text);
  });

  child.on('exit', (code) => {
    const exitAt = new Date().toISOString();
    const status = code === 0 || code === null ? 'stopped' : 'crashed';
    db.update(projectProcesses)
      .set({
        pid: null,
        status,
        exitCode: code,
        stoppedAt: exitAt,
        lastError: code && code !== 0 ? `Exited with code ${code}` : null,
        updatedAt: exitAt,
      })
      .where(eq(projectProcesses.id, procId))
      .run();

    db.insert(projectProcessEvents)
      .values({
        id: crypto.randomUUID(),
        projectProcessId: procId,
        eventType: status === 'crashed' ? 'crash' : 'exit',
        message: `Exited with code ${code ?? 'signal'}`,
      })
      .run();
    appendProjectLog(proj.id, svc.id, 'system', `Process exited (code=${code ?? 'signal'})`);
  });

  child.unref();
  return { pid: child.pid, processRecordId: procId };
}

export function stopProjectService(serviceId: string): void {
  const { db } = ensureDatabaseReady();
  const proc = db
    .select()
    .from(projectProcesses)
    .where(eq(projectProcesses.serviceId, serviceId))
    .get();
  if (!proc) return;

  if (proc.pid && isPidAlive(proc.pid)) {
    terminatePidGracefully(proc.pid, false);
  }
  const now = new Date().toISOString();
  db.update(projectProcesses)
    .set({
      pid: null,
      status: 'stopped',
      stoppedAt: now,
      updatedAt: now,
    })
    .where(eq(projectProcesses.id, proc.id))
    .run();

  db.insert(projectProcessEvents)
    .values({
      id: crypto.randomUUID(),
      projectProcessId: proc.id,
      eventType: 'stop',
      message: 'Stopped by user',
    })
    .run();
}

export function reconcileProjectProcesses(): number {
  const { db } = ensureDatabaseReady();
  const procs = db.select().from(projectProcesses).all();
  let reconciled = 0;
  for (const p of procs) {
    if (p.status === 'running' && (!p.pid || !isPidAlive(p.pid))) {
      db.update(projectProcesses)
        .set({ status: 'stopped', pid: null, updatedAt: new Date().toISOString() })
        .where(eq(projectProcesses.id, p.id))
        .run();
      reconciled++;
    }
  }
  return reconciled;
}

/**
 * Reads status of HostQubix-owned PM2 processes using isolated PM2_HOME.
 * Never touches unrelated global PM2 processes.
 */
export function getIsolatedPm2Status(): Array<{
  name: string;
  pid: number | null;
  status: string;
  cpuPercent: number | null;
  memoryBytes: number | null;
  restartCount: number;
  uptimeMs: number | null;
}> {
  const paths = getAppPaths();
  try {
    const res = spawnSync('node_modules/.bin/pm2', ['jlist'], {
      env: { ...process.env, PM2_HOME: paths.pm2Home },
      encoding: 'utf8',
      timeout: 5000,
    });
    if (res.status !== 0 || !res.stdout) return [];
    const list = JSON.parse(res.stdout) as Array<{
      name: string;
      pid?: number;
      pm2_env?: { status?: string; restart_time?: number; pm_uptime?: number };
      monit?: { cpu?: number; memory?: number };
    }>;
    return list
      .filter((item) => item.name.startsWith('connect-') || item.name.startsWith('hostqubix-'))
      .map((item) => ({
        name: item.name,
        pid: item.pid ?? null,
        status: item.pm2_env?.status ?? 'unknown',
        cpuPercent: item.monit?.cpu ?? null,
        memoryBytes: item.monit?.memory ?? null,
        restartCount: item.pm2_env?.restart_time ?? 0,
        uptimeMs: item.pm2_env?.pm_uptime ? Date.now() - item.pm2_env.pm_uptime : null,
      }));
  } catch {
    return [];
  }
}

export function upsertManagedProcessState(params: {
  name: string;
  processType: string;
  supervisor?: string;
  pid?: number | null;
  status: string;
  cpuPercent?: number | null;
  memoryBytes?: number | null;
}): void {
  const { db } = ensureDatabaseReady();
  const now = new Date().toISOString();
  const existing = db
    .select()
    .from(managedProcesses)
    .where(eq(managedProcesses.name, params.name))
    .get();

  if (existing) {
    db.update(managedProcesses)
      .set({
        pid: params.pid ?? existing.pid,
        status: params.status,
        cpuPercent: params.cpuPercent ?? existing.cpuPercent,
        memoryBytes: params.memoryBytes ?? existing.memoryBytes,
        updatedAt: now,
      })
      .where(eq(managedProcesses.id, existing.id))
      .run();
  } else {
    db.insert(managedProcesses)
      .values({
        id: crypto.randomUUID(),
        name: params.name,
        processType: params.processType,
        supervisor: params.supervisor ?? 'pm2',
        pid: params.pid ?? null,
        status: params.status,
        cpuPercent: params.cpuPercent ?? null,
        memoryBytes: params.memoryBytes ?? null,
        startedAt: params.status === 'running' ? now : null,
        updatedAt: now,
      })
      .run();
  }
}
