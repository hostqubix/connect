import { APP_NAME, APP_VERSION } from '@/config/constants';
import { jsonOk } from '@/server/auth/http';
import { getSetupStatus } from '@/server/auth/setup';
import { detectCloudflared } from '@/server/cloudflared/manager';
import { getMasterKeyStatus } from '@/server/encryption/key-store';
import { detectPlatformCapabilities } from '@/server/platforms';
import { ensureAppDirectories } from '@/server/storage/paths';

export const runtime = 'nodejs';

export async function GET() {
  const paths = ensureAppDirectories();
  const status = getSetupStatus();
  const system = detectPlatformCapabilities(paths.root);
  const cloudflared = detectCloudflared();
  const encryption = getMasterKeyStatus();

  return jsonOk({
    appName: APP_NAME,
    version: APP_VERSION,
    ...status,
    dataDir: paths.root,
    system,
    cloudflared,
    encryption: {
      initialized: encryption.initialized,
      keyId: encryption.keyId,
      source: encryption.source,
    },
  });
}
