import { jsonOk, requireAuth } from '@/server/auth/http';
import { getMailOverview } from '@/server/mail/deliveries';
import { isPortListening } from '@/server/runtime/supervisor';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const auth = requireAuth(req, { permission: 'traffic.metadata.view', checkCsrf: false });
  if (!auth.ok) return auth.response;

  const overview = getMailOverview();
  const checkHost = overview.settings.host === '0.0.0.0' || overview.settings.host === '::'
    ? '127.0.0.1'
    : overview.settings.host;
  const listening = overview.settings.enabled
    ? await isPortListening(checkHost, overview.settings.port, 500)
    : false;

  return jsonOk({ ...overview, listening });
}
