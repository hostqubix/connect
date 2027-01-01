import { APP_NAME, APP_VERSION } from '@/config/constants';
import { jsonOk } from '@/server/auth/http';
import { ensureDatabaseReady } from '@/server/database/migrate';

export const runtime = 'nodejs';

export async function GET() {
  ensureDatabaseReady();
  return jsonOk({
    status: 'ok',
    service: APP_NAME,
    version: APP_VERSION,
    timestamp: new Date().toISOString(),
  });
}
