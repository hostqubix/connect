import { z } from 'zod';
import { jsonError, jsonOk, requireAuth } from '@/server/auth/http';
import {
  detectCloudflared,
  fetchLatestCloudflaredRelease,
  getConnectorLogTail,
  installOfficialCloudflaredBinary,
  reconcileConnectorStates,
  startManagedConnector,
  stopManagedConnector,
} from '@/server/cloudflared/manager';
import { ensureDatabaseReady } from '@/server/database/migrate';
import { cloudflaredServices } from '@/server/database/schema';
import { detectPlatformCapabilities } from '@/server/platforms';
import { getAppPaths } from '@/server/storage/paths';

export const runtime = 'nodejs';

export async function GET(req: Request) {
  const auth = requireAuth(req, { checkCsrf: false });
  if (!auth.ok) return auth.response;

  reconcileConnectorStates();
  const paths = getAppPaths();
  const status = detectCloudflared();
  const platform = detectPlatformCapabilities(paths.root);
  const { db } = ensureDatabaseReady();
  const connectors = db
    .select()
    .from(cloudflaredServices)
    .all()
    .map((c) => ({
      ...c,
      logTail: getConnectorLogTail(c.connectorKey, 2048),
    }));

  const checkLatest = new URL(req.url).searchParams.get('checkLatest') === 'true';
  let latest: { version: string; assetUrl: string | null; htmlUrl: string } | null = null;
  if (checkLatest) {
    try {
      latest = await fetchLatestCloudflaredRelease();
    } catch {
      latest = null;
    }
  }

  return jsonOk({ status, platform, connectors, latest });
}

const actionSchema = z.object({
  action: z.enum(['verify', 'install', 'start_connector', 'stop_connector', 'restart_connector']),
  customPath: z.string().trim().optional(),
  connectorServiceId: z.string().uuid().optional(),
});

export async function POST(req: Request) {
  const auth = requireAuth(req, { permission: 'processes.manage' });
  if (!auth.ok) return auth.response;

  const parsed = actionSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return jsonError('VALIDATION_ERROR', 'Invalid cloudflared action.', 400);
  }

  try {
    if (parsed.data.action === 'verify') {
      return jsonOk(detectCloudflared(parsed.data.customPath));
    }
    if (parsed.data.action === 'install') {
      const installed = await installOfficialCloudflaredBinary();
      return jsonOk(installed);
    }
    if (!parsed.data.connectorServiceId) {
      return jsonError('VALIDATION_ERROR', 'connectorServiceId required.', 400);
    }
    if (parsed.data.action === 'start_connector') {
      return jsonOk(startManagedConnector(parsed.data.connectorServiceId));
    }
    if (parsed.data.action === 'stop_connector') {
      stopManagedConnector(parsed.data.connectorServiceId);
      return jsonOk({ stopped: true });
    }
    stopManagedConnector(parsed.data.connectorServiceId);
    return jsonOk(startManagedConnector(parsed.data.connectorServiceId));
  } catch (err) {
    return jsonError('CLOUDFLARED_ACTION_FAILED', (err as Error).message, 500);
  }
}
