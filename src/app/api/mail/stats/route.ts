import { jsonOk, requireAuth } from '@/server/auth/http';
import { getMailStats } from '@/server/mail/storage';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const auth = requireAuth(req, { permission: 'traffic.metadata.view', checkCsrf: false });
  if (!auth.ok) return auth.response;
  return jsonOk(getMailStats());
}
