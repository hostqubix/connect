import { desc } from 'drizzle-orm';
import { jsonOk, requireAuth } from '@/server/auth/http';
import { ensureDatabaseReady } from '@/server/database/migrate';
import { mailEvents } from '@/server/database/schema';
import { getMailSettings } from '@/server/mail/settings';
import { getMailStats } from '@/server/mail/storage';
import { isPortListening, readRuntimeMetadata } from '@/server/runtime/supervisor';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const auth = requireAuth(req, { permission: 'traffic.metadata.view', checkCsrf: false });
  if (!auth.ok) return auth.response;

  const settings = getMailSettings();
  const checkHost = settings.host === '0.0.0.0' || settings.host === '::' ? '127.0.0.1' : settings.host;
  const listening = settings.enabled ? await isPortListening(checkHost, settings.port, 500) : false;
  const meta = readRuntimeMetadata();
  const component = meta?.components?.mail ?? null;
  const stats = getMailStats();
  const { db } = ensureDatabaseReady();
  const recentEvents = db
    .select()
    .from(mailEvents)
    .orderBy(desc(mailEvents.createdAt))
    .limit(20)
    .all();

  return jsonOk({
    enabled: settings.enabled,
    listening,
    host: settings.host,
    port: settings.port,
    tlsMode: settings.tlsMode,
    authMode: settings.authMode,
    allowRemote: settings.allowRemote,
    chaosEnabled: settings.chaos.enabled,
    component,
    stats,
    recentEvents,
  });
}
