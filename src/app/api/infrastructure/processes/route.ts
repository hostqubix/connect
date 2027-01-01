import { desc } from 'drizzle-orm';
import { z } from 'zod';
import { jsonError, jsonOk, requireAuth } from '@/server/auth/http';
import { ensureDatabaseReady } from '@/server/database/migrate';
import { backgroundJobs, managedProcesses, processLogs } from '@/server/database/schema';
import { cancelJob } from '@/server/jobs/queue';
import { getIsolatedPm2Status } from '@/server/processes/supervisor';

export const runtime = 'nodejs';

export async function GET(req: Request) {
  const auth = requireAuth(req, { checkCsrf: false });
  if (!auth.ok) return auth.response;

  const { db } = ensureDatabaseReady();
  const processes = db.select().from(managedProcesses).all();
  const pm2 = getIsolatedPm2Status();
  const jobs = db.select().from(backgroundJobs).orderBy(desc(backgroundJobs.createdAt)).limit(50).all();
  const logs = db.select().from(processLogs).orderBy(desc(processLogs.createdAt)).limit(100).all();

  return jsonOk({ processes, pm2, jobs, logs });
}

export async function POST(req: Request) {
  const auth = requireAuth(req, { permission: 'processes.manage' });
  if (!auth.ok) return auth.response;

  const parsed = z
    .object({ action: z.literal('cancel_job'), jobId: z.string().uuid() })
    .safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError('VALIDATION_ERROR', 'Invalid request.', 400);

  const ok = cancelJob(parsed.data.jobId);
  return jsonOk({ cancelled: ok });
}
