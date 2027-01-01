import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { recoverInterruptedApiLogs } from '@/server/cloudflare/client';
import { reconcileConnectorStates } from '@/server/cloudflared/manager';
import { ensureDatabaseReady } from '@/server/database/migrate';
import {
  claimNextJob,
  completeJob,
  failJob,
  recoverExpiredJobLeases,
  updateJobProgress,
} from '@/server/jobs/queue';
import { logApplication } from '@/server/logging/logger';
import { runDueHealthChecks } from '@/server/monitoring/engine';
import { reconcileProjectProcesses, upsertManagedProcessState } from '@/server/processes/supervisor';
import { createConsistentBackup, runRetentionCleanup } from '@/server/storage/maintenance';
import { ensureAppDirectories } from '@/server/storage/paths';
import { synchronizeCloudflareConnection } from '@/server/synchronization/engine';
import { aggregateRecentTrafficStatistics } from '@/server/traffic/capture';

const WORKER_ID = `worker-${process.pid}-${crypto.randomUUID().slice(0, 6)}`;
let shuttingDown = false;

async function processOneJob(): Promise<boolean> {
  const job = claimNextJob(WORKER_ID);
  if (!job) return false;

  const payload = JSON.parse(job.payloadJson || '{}') as Record<string, unknown>;
  try {
    updateJobProgress(job.id, 10, `Running ${job.jobType}`);
    switch (job.jobType) {
      case 'cloudflare.sync': {
        const res = await synchronizeCloudflareConnection({
          connectionId: String(payload.connectionId),
          scope: (payload.scope as 'full') || 'full',
          trigger: (payload.trigger as 'manual') || 'manual',
          source: 'worker',
          correlationId: job.correlationId ?? undefined,
          backgroundJobId: job.id,
        });
        completeJob(job.id, job.attemptId, res);
        break;
      }
      case 'storage.retention_cleanup': {
        const res = runRetentionCleanup();
        completeJob(job.id, job.attemptId, res);
        break;
      }
      case 'storage.backup': {
        const res = await createConsistentBackup({
          name: typeof payload.name === 'string' ? payload.name : undefined,
        });
        completeJob(job.id, job.attemptId, res);
        break;
      }
      case 'traffic.aggregate': {
        const res = aggregateRecentTrafficStatistics(120);
        completeJob(job.id, job.attemptId, res);
        break;
      }
      default:
        completeJob(job.id, job.attemptId, { skipped: true, reason: `Unknown job type ${job.jobType}` });
        break;
    }
  } catch (err) {
    failJob(job.id, job.attemptId, (err as Error).message);
  }
  return true;
}

async function main() {
  const paths = ensureAppDirectories();
  const pidFile = path.join(paths.runtimeDir, 'worker.pid');
  fs.writeFileSync(pidFile, `${process.pid}\n`);
  ensureDatabaseReady();

  // Crash recovery on startup
  const recoveredApi = recoverInterruptedApiLogs();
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
    message: `Worker started (${WORKER_ID}); recovered ${recoveredApi} API logs and ${recoveredLeases} job leases.`,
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
  console.error('[hostqubix-worker] fatal startup error:', err);
  process.exit(1);
});
