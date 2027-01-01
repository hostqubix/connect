import { z } from 'zod';
import { jsonError, jsonOk, requireAuth } from '@/server/auth/http';
import { probeConnectionCapabilities } from '@/server/cloudflare/capabilities';
import { enqueueJob } from '@/server/jobs/queue';
import { synchronizeCloudflareConnection } from '@/server/synchronization/engine';

export const runtime = 'nodejs';

const syncSchema = z.object({
  connectionId: z.string().uuid(),
  scope: z
    .enum(['full', 'accounts', 'zones', 'tunnels', 'dns', 'routes', 'access'])
    .default('full'),
  async: z.boolean().default(false),
});

export async function POST(req: Request) {
  const auth = requireAuth(req, { permission: 'cloudflare.accounts.manage' });
  if (!auth.ok) return auth.response;

  const parsed = syncSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return jsonError('VALIDATION_ERROR', 'Valid connectionId required.', 400);
  }

  if (parsed.data.async) {
    const jobId = enqueueJob({
      jobType: 'cloudflare.sync',
      resourceKey: `cf_sync:${parsed.data.connectionId}:${parsed.data.scope}`,
      payload: {
        connectionId: parsed.data.connectionId,
        scope: parsed.data.scope,
        trigger: 'manual',
      },
    });
    return jsonOk({ jobId, queued: true }, {}, 202);
  }

  try {
    const capabilities = await probeConnectionCapabilities(parsed.data.connectionId).catch(() => null);
    const result = await synchronizeCloudflareConnection({
      connectionId: parsed.data.connectionId,
      scope: parsed.data.scope,
      trigger: 'manual',
      source: 'web',
      userId: auth.session.user.id,
    });
    return jsonOk({ ...result, capabilities });
  } catch (err) {
    return jsonError('SYNC_FAILED', (err as Error).message, 409);
  }
}
