import { eq } from 'drizzle-orm';
import { DEFAULT_GATEWAY_PORT, DEFAULT_HOST } from '@/config/constants';
import { ensureDatabaseReady } from '@/server/database/migrate';
import { gatewayInstances } from '@/server/database/schema';
import { createGatewayServer } from '@/server/gateway/proxy';
import { upsertManagedProcessState } from '@/server/processes/supervisor';
import { ensureAppDirectories } from '@/server/storage/paths';

async function main() {
  ensureAppDirectories();
  const { db } = ensureDatabaseReady();

  const host = process.env.HOSTQUBIX_HOST || DEFAULT_HOST;
  const port = Number(process.env.HOSTQUBIX_GATEWAY_PORT || DEFAULT_GATEWAY_PORT);

  const gw = createGatewayServer({ host, port, instanceId: 'gateway_primary', enableDbHeartbeat: true });

  await new Promise<void>((resolve, reject) => {
    gw.server.once('error', reject);
    gw.server.listen(port, host, () => resolve());
  });

  const now = new Date().toISOString();
  db.update(gatewayInstances)
    .set({
      listenHost: host,
      listenPort: port,
      status: 'running',
      pid: process.pid,
      startedAt: now,
      lastHeartbeatAt: now,
      updatedAt: now,
    })
    .where(eq(gatewayInstances.id, 'gateway_primary'))
    .run();

  upsertManagedProcessState({
    name: 'connect-gateway',
    processType: 'gateway',
    pid: process.pid,
    status: 'running',
  });

  console.log(`[connect-gateway] listening on http://${host}:${port}`);

  const shutdown = async (signal: string) => {
    console.log(`[connect-gateway] received ${signal}, draining connections...`);
    db.update(gatewayInstances)
      .set({ status: 'stopped', pid: null, updatedAt: new Date().toISOString() })
      .where(eq(gatewayInstances.id, 'gateway_primary'))
      .run();
    upsertManagedProcessState({
      name: 'connect-gateway',
      processType: 'gateway',
      pid: null,
      status: 'stopped',
    });
    await gw.close();
    process.exit(0);
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err) => {
  console.error('[hostqubix-gateway] fatal startup error:', err);
  process.exit(1);
});
