import crypto from 'node:crypto';
import { and, asc, eq, isNull, lte, or } from 'drizzle-orm';
import { ensureDatabaseReady } from '@/server/database/migrate';
import { backgroundJobs, jobAttempts, jobLogs } from '@/server/database/schema';

export interface EnqueueJobInput {
  jobType: string;
  payload?: Record<string, unknown>;
  correlationId?: string;
  resourceKey?: string;
  priority?: number;
  maxAttempts?: number;
  timeoutMs?: number;
  runAfter?: Date;
}

export function enqueueJob(input: EnqueueJobInput): string {
  const { db, sqlite } = ensureDatabaseReady();
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const runAfterIso = input.runAfter ? input.runAfter.toISOString() : now;

  // Prevent duplicate active jobs on the same resourceKey
  if (input.resourceKey) {
    const active = sqlite
      .prepare(
        "SELECT id FROM background_jobs WHERE resource_key = ? AND status IN ('pending', 'running') LIMIT 1",
      )
      .get(input.resourceKey) as { id: string } | undefined;
    if (active) {
      return active.id;
    }
  }

  db.insert(backgroundJobs)
    .values({
      id,
      jobType: input.jobType,
      correlationId: input.correlationId ?? crypto.randomUUID(),
      resourceKey: input.resourceKey ?? null,
      payloadJson: JSON.stringify(input.payload ?? {}),
      status: 'pending',
      priority: input.priority ?? 100,
      maxAttempts: input.maxAttempts ?? 3,
      timeoutMs: input.timeoutMs ?? 120_000,
      runAfter: runAfterIso,
      createdAt: now,
      updatedAt: now,
    })
    .run();

  return id;
}

export function claimNextJob(workerId: string, leaseDurationMs = 60_000) {
  const { sqlite, db } = ensureDatabaseReady();
  const now = new Date();
  const nowIso = now.toISOString();
  const leaseExpiresAt = new Date(now.getTime() + leaseDurationMs).toISOString();

  return sqlite
    .transaction(() => {
      const candidate = db
        .select()
        .from(backgroundJobs)
        .where(
          and(
            eq(backgroundJobs.status, 'pending'),
            lte(backgroundJobs.runAfter, nowIso),
            or(isNull(backgroundJobs.leaseExpiresAt), lte(backgroundJobs.leaseExpiresAt, nowIso)),
          ),
        )
        .orderBy(asc(backgroundJobs.priority), asc(backgroundJobs.runAfter))
        .limit(1)
        .get();

      if (!candidate) return null;

      const updated = sqlite
        .prepare(
          `UPDATE background_jobs
           SET status = 'running', locked_by = ?, lease_expires_at = ?, attempts = attempts + 1,
               started_at = ?, updated_at = ?
           WHERE id = ? AND status = 'pending'`,
        )
        .run(workerId, leaseExpiresAt, nowIso, nowIso, candidate.id);

      if (updated.changes !== 1) return null;

      const attemptId = crypto.randomUUID();
      db.insert(jobAttempts)
        .values({
          id: attemptId,
          jobId: candidate.id,
          attemptNumber: candidate.attempts + 1,
          status: 'running',
          workerId,
          startedAt: nowIso,
        })
        .run();

      return {
        ...candidate,
        attempts: candidate.attempts + 1,
        attemptId,
      };
    })
    .immediate();
}

export function recoverExpiredJobLeases(): number {
  const { sqlite } = ensureDatabaseReady();
  const nowIso = new Date().toISOString();
  const res = sqlite
    .prepare(
      `UPDATE background_jobs
       SET status = CASE WHEN attempts >= max_attempts THEN 'failed' ELSE 'pending' END,
           locked_by = NULL,
           lease_expires_at = NULL,
           error_message = CASE WHEN attempts >= max_attempts THEN 'Lease expired after maximum attempts.' ELSE 'Lease expired; requeued after worker recovery.' END,
           updated_at = ?
       WHERE status = 'running' AND lease_expires_at IS NOT NULL AND lease_expires_at < ?`,
    )
    .run(nowIso, nowIso);
  return res.changes;
}

export function renewJobLease(jobId: string, workerId: string, leaseDurationMs = 60_000): boolean {
  const { sqlite } = ensureDatabaseReady();
  const now = new Date();
  const leaseExpiresAt = new Date(now.getTime() + leaseDurationMs).toISOString();
  const res = sqlite
    .prepare(
      "UPDATE background_jobs SET lease_expires_at = ?, updated_at = ? WHERE id = ? AND status = 'running' AND locked_by = ?",
    )
    .run(leaseExpiresAt, now.toISOString(), jobId, workerId);
  return res.changes === 1;
}

export function completeJob(jobId: string, attemptId: string, result?: unknown, workerId?: string): boolean {
  const { db, sqlite } = ensureDatabaseReady();
  const now = new Date().toISOString();
  const resultJson = result !== undefined ? JSON.stringify(result) : null;

  // Verify lease ownership when workerId is supplied so stale workers cannot overwrite newer results
  const res = workerId
    ? sqlite
        .prepare(
          `UPDATE background_jobs
           SET status = 'completed', progress_percent = 100, progress_message = 'Completed',
               result_json = ?, locked_by = NULL, lease_expires_at = NULL, completed_at = ?, updated_at = ?
           WHERE id = ? AND status = 'running' AND locked_by = ?`,
        )
        .run(resultJson, now, now, jobId, workerId)
    : sqlite
        .prepare(
          `UPDATE background_jobs
           SET status = 'completed', progress_percent = 100, progress_message = 'Completed',
               result_json = ?, locked_by = NULL, lease_expires_at = NULL, completed_at = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(resultJson, now, now, jobId);

  if (res.changes !== 1) return false;

  db.update(jobAttempts)
    .set({ status: 'completed', completedAt: now })
    .where(eq(jobAttempts.id, attemptId))
    .run();
  return true;
}

export function failJob(jobId: string, attemptId: string, errorMessage: string, workerId?: string): boolean {
  const { db, sqlite } = ensureDatabaseReady();
  const job = db.select().from(backgroundJobs).where(eq(backgroundJobs.id, jobId)).get();
  const now = new Date().toISOString();

  db.update(jobAttempts)
    .set({ status: 'failed', errorMessage, completedAt: now })
    .where(eq(jobAttempts.id, attemptId))
    .run();

  if (!job) return false;
  if (workerId && job.lockedBy !== workerId) return false;

  const shouldRetry = job.attempts < job.maxAttempts;
  const jitter = Math.floor(Math.random() * 1000);
  const retryDelayMs = Math.min(2000 * 2 ** job.attempts + jitter, 60_000);
  const runAfter = new Date(Date.now() + retryDelayMs).toISOString();

  const res = workerId
    ? sqlite
        .prepare(
          `UPDATE background_jobs
           SET status = ?, error_message = ?, locked_by = NULL, lease_expires_at = NULL,
               run_after = ?, completed_at = ?, updated_at = ?
           WHERE id = ? AND status = 'running' AND locked_by = ?`,
        )
        .run(
          shouldRetry ? 'pending' : 'failed',
          errorMessage,
          shouldRetry ? runAfter : job.runAfter,
          shouldRetry ? null : now,
          now,
          jobId,
          workerId,
        )
    : sqlite
        .prepare(
          `UPDATE background_jobs
           SET status = ?, error_message = ?, locked_by = NULL, lease_expires_at = NULL,
               run_after = ?, completed_at = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          shouldRetry ? 'pending' : 'failed',
          errorMessage,
          shouldRetry ? runAfter : job.runAfter,
          shouldRetry ? null : now,
          now,
          jobId,
        );
  return res.changes === 1;
}

export function updateJobProgress(jobId: string, percent: number, message: string): void {
  const { db } = ensureDatabaseReady();
  db.update(backgroundJobs)
    .set({
      progressPercent: Math.max(0, Math.min(100, Math.round(percent))),
      progressMessage: message,
      updatedAt: new Date().toISOString(),
    })
    .where(eq(backgroundJobs.id, jobId))
    .run();
}

export function appendJobLog(
  jobId: string,
  message: string,
  level: 'info' | 'warn' | 'error' = 'info',
  metadata?: unknown,
): void {
  const { db } = ensureDatabaseReady();
  db.insert(jobLogs)
    .values({
      id: crypto.randomUUID(),
      jobId,
      level,
      message,
      metadataJson: metadata ? JSON.stringify(metadata) : null,
    })
    .run();
}

export function cancelJob(jobId: string): boolean {
  const { sqlite } = ensureDatabaseReady();
  const now = new Date().toISOString();
  const res = sqlite
    .prepare(
      `UPDATE background_jobs
       SET status = 'cancelled', locked_by = NULL, lease_expires_at = NULL, completed_at = ?, updated_at = ?
       WHERE id = ? AND status IN ('pending', 'running')`,
    )
    .run(now, now, jobId);
  return res.changes > 0;
}

export function isQueuePaused(): boolean {
  const { sqlite } = ensureDatabaseReady();
  try {
    const row = sqlite
      .prepare("SELECT value_json FROM application_runtime_state WHERE key = 'queue_paused'")
      .get() as { value_json: string } | undefined;
    if (!row) return false;
    const parsed = JSON.parse(row.value_json) as { paused?: boolean };
    return Boolean(parsed.paused);
  } catch {
    return false;
  }
}

export function setQueuePaused(paused: boolean): void {
  const { sqlite } = ensureDatabaseReady();
  const now = new Date().toISOString();
  sqlite
    .prepare(
      `INSERT INTO application_runtime_state (key, value_json, updated_at)
       VALUES ('queue_paused', ?, ?)
       ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
    )
    .run(JSON.stringify({ paused, updatedAt: now }), now);
}

export function getQueueStats(): {
  paused: boolean;
  counts: Record<string, number>;
  total: number;
} {
  const { sqlite } = ensureDatabaseReady();
  const rows = sqlite
    .prepare('SELECT status, COUNT(*) as cnt FROM background_jobs GROUP BY status')
    .all() as Array<{ status: string; cnt: number }>;
  const counts: Record<string, number> = {
    pending: 0,
    running: 0,
    completed: 0,
    failed: 0,
    cancelled: 0,
    dead_letter: 0,
  };
  let total = 0;
  for (const r of rows) {
    counts[r.status] = Number(r.cnt);
    total += Number(r.cnt);
  }
  return {
    paused: isQueuePaused(),
    counts,
    total,
  };
}

export function listJobs(options: { status?: string; limit?: number } = {}) {
  const { sqlite } = ensureDatabaseReady();
  const limit = Math.min(200, Math.max(1, options.limit ?? 50));
  if (options.status) {
    return sqlite
      .prepare('SELECT * FROM background_jobs WHERE status = ? ORDER BY created_at DESC LIMIT ?')
      .all(options.status, limit) as Array<Record<string, unknown>>;
  }
  return sqlite
    .prepare('SELECT * FROM background_jobs ORDER BY created_at DESC LIMIT ?')
    .all(limit) as Array<Record<string, unknown>>;
}

export function retryJob(jobId: string): boolean {
  const { sqlite } = ensureDatabaseReady();
  const now = new Date().toISOString();
  const res = sqlite
    .prepare(
      `UPDATE background_jobs
       SET status = 'pending', attempts = 0, error_message = NULL, locked_by = NULL,
           lease_expires_at = NULL, run_after = ?, completed_at = NULL, updated_at = ?
       WHERE id = ? AND status IN ('failed', 'cancelled', 'dead_letter')`,
    )
    .run(now, now, jobId);
  return res.changes > 0;
}

export function purgeJobs(statuses: string[] = ['completed', 'cancelled']): number {
  const { sqlite } = ensureDatabaseReady();
  const allowed = statuses.filter((s) =>
    ['completed', 'cancelled', 'failed', 'dead_letter'].includes(s),
  );
  if (allowed.length === 0) return 0;
  const placeholders = allowed.map(() => '?').join(', ');
  const res = sqlite
    .prepare(`DELETE FROM background_jobs WHERE status IN (${placeholders})`)
    .run(...allowed);
  return res.changes;
}
