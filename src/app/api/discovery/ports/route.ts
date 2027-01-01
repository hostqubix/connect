import { jsonOk, requireAuth } from '@/server/auth/http';
import { discoverListeningServices } from '@/server/discovery/ports';

export const runtime = 'nodejs';

export async function GET(req: Request) {
  const auth = requireAuth(req, { checkCsrf: false });
  if (!auth.ok) return auth.response;

  const url = new URL(req.url);
  const probe = url.searchParams.get('probe') === 'true';
  const services = await discoverListeningServices({ probe });
  return jsonOk({ services, count: services.length, scannedAt: new Date().toISOString() });
}
