import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { recoverInterruptedApiLogs, scrubLeakedApiRequestLogs } from '@/server/cloudflare/client';
import { reconcileConnectorStates } from '@/server/cloudflared/manager';
import { ensureDatabaseReady } from '@/server/database/migrate';
import {
  claimNextJob,
  completeJob,
  failJob,
  isQueuePaused,
  recoverExpiredJobLeases,
  renewJobLease,
  updateJobProgress,
} from '@/server/jobs/queue';
import { logApplication } from '@/server/logging/logger';
import { runDueHealthChecks } from '@/server/monitoring/engine';
import { reconcileProjectProcesses, upsertManagedProcessState } from '@/server/processes/supervisor';
import { runMailRetentionCleanup } from '@/server/mail/storage';
import { createConsistentBackup, runRetentionCleanup } from '@/server/storage/maintenance';
import { ensureAppDirectories } from '@/server/storage/paths';
import { synchronizeCloudflareConnection } from '@/server/synchronization/engine';
import { aggregateRecentTrafficStatistics } from '@/server/traffic/capture';

const WORKER_ID = `worker-${process.pid}-${crypto.randomUUID().slice(0, 6)}`;
let shuttingDown = false;

async function processOneJob(): Promise<boolean> {
  if (isQueuePaused()) return false;
  const job = claimNextJob(WORKER_ID);
  if (!job) return false;

  const payload = JSON.parse(job.payloadJson || '{}') as Record<string, unknown>;
  const leaseHeartbeat = setInterval(() => {
    renewJobLease(job.id, WORKER_ID, 60_000);
  }, 20_000);
  leaseHeartbeat.unref();

  try {
    updateJobProgress(job.id, 10, `Running ${job.jobType}`);
    const timeoutMs = Math.max(5_000, Math.min(job.timeoutMs ?? 120_000, 600_000));
    const withTimeout = <T>(promise: Promise<T>): Promise<T> =>
      new Promise<T>((resolve, reject) => {
        const t = setTimeout(() => reject(new Error(`Job timed out after ${timeoutMs}ms`)), timeoutMs);
        promise.then(
          (val) => {
            clearTimeout(t);
            resolve(val);
          },
          (err) => {
            clearTimeout(t);
            reject(err);
          },
        );
      });

    switch (job.jobType) {
      case 'cloudflare.sync': {
        const res = await withTimeout(
          synchronizeCloudflareConnection({
            connectionId: String(payload.connectionId),
            scope: (payload.scope as 'full') || 'full',
            trigger: (payload.trigger as 'manual') || 'manual',
            source: 'worker',
            correlationId: job.correlationId ?? undefined,
            backgroundJobId: job.id,
          }),
        );
        completeJob(job.id, job.attemptId, res, WORKER_ID);
        break;
      }
      case 'storage.retention_cleanup': {
        const res = runRetentionCleanup();
        completeJob(job.id, job.attemptId, res, WORKER_ID);
        break;
      }
      case 'storage.backup': {
        const res = await withTimeout(
          createConsistentBackup({
            name: typeof payload.name === 'string' ? payload.name : undefined,
          }),
        );
        completeJob(job.id, job.attemptId, res, WORKER_ID);
        break;
      }
      case 'traffic.aggregate': {
        const res = aggregateRecentTrafficStatistics(120);
        completeJob(job.id, job.attemptId, res, WORKER_ID);
        break;
      }
      default:
        // Unsupported job types must fail rather than silently completing
        failJob(job.id, job.attemptId, `Unsupported job type: ${job.jobType}`, WORKER_ID);
        break;
    }
  } catch (err) {
    failJob(job.id, job.attemptId, (err as Error).message, WORKER_ID);
  } finally {
    clearInterval(leaseHeartbeat);
  }
  return true;
}

async function main() {
  const paths = ensureAppDirectories();
  const pidFile = path.join(paths.runtimeDir, 'worker.pid');
  fs.writeFileSync(pidFile, `${process.pid}\n`);
  ensureDatabaseReady();

  // Crash recovery & historical secret log scrub on startup
  const recoveredApi = recoverInterruptedApiLogs();
  const scrubbedLogs = scrubLeakedApiRequestLogs();
  const recoveredLeases = recoverExpiredJobLeases();
  reconcileConnectorStates();
  reconcileProjectProcesses();

  upsertManagedProcessState({
    name: 'connect-worker',
    processType: 'worker',
    pid: process.pid,
    status: 'running',
  });

  logApplication({
    source: 'worker',
    category: 'lifecycle',
    message: `Worker started (${WORKER_ID}); recovered ${recoveredApi} stale API logs, scrubbed ${scrubbedLogs} sensitive log entries, recovered ${recoveredLeases} job leases.`,
  });

  console.log(`[connect-worker] running as ${WORKER_ID}`);

  let lastReconcile = 0;
  let lastAggregate = 0;
  let lastRetention = 0;

  const tick = async () => {
    if (shuttingDown) return;
    try {
      await processOneJob();
      await runDueHealthChecks(8);

      const now = Date.now();
      if (now - lastReconcile > 15_000) {
        reconcileConnectorStates();
        reconcileProjectProcesses();
        recoverExpiredJobLeases();
        lastReconcile = now;
      }
      if (now - lastAggregate > 60_000) {
        aggregateRecentTrafficStatistics(60);
        lastAggregate = now;
      }
      if (now - lastRetention > 6 * 3_600_000) {
        runRetentionCleanup();
        runMailRetentionCleanup();
        lastRetention = now;
      }
    } catch (err) {
      logApplication({
        level: 'error',
        source: 'worker',
        category: 'scheduler',
        message: `Worker tick error: ${(err as Error).message}`,
      });
    }
  };

  const interval = setInterval(() => void tick(), 2000);
  void tick();

  const shutdown = (signal: string) => {
    shuttingDown = true;
    clearInterval(interval);
    try {
      fs.rmSync(pidFile, { force: true });
    } catch {
      // ignore
    }
    upsertManagedProcessState({
      name: 'connect-worker',
      processType: 'worker',
      pid: null,
      status: 'stopped',
    });
    console.log(`[connect-worker] received ${signal}, exiting cleanly.`);
    process.exit(0);
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err) => {
  console.error('[connect-worker] fatal startup error:', err);
  process.exit(1);
});
