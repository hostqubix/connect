import { createConnectMailServer } from '@/server/mail/smtp-server';
import { getMailSettings } from '@/server/mail/settings';
import { cleanupOrphanMailFiles, recordMailEvent } from '@/server/mail/storage';
import { ensureDatabaseReady } from '@/server/database/migrate';
import { upsertManagedProcessState } from '@/server/processes/supervisor';
import { ensureAppDirectories } from '@/server/storage/paths';

async function main() {
  ensureAppDirectories();
  ensureDatabaseReady();
  cleanupOrphanMailFiles();

  const settings = getMailSettings();
  if (!settings.enabled) {
    upsertManagedProcessState({
      name: 'connect-mail',
      processType: 'mail',
      pid: null,
      status: 'stopped',
    });
    console.log('[connect-mail] disabled in settings (CONNECT_MAIL_ENABLED=false); exiting cleanly.');
    process.exit(0);
  }

  const host = process.env.CONNECT_MAIL_HOST || settings.host;
  const port = Number(process.env.CONNECT_MAIL_PORT || settings.port);

  const mailHandle = createConnectMailServer({ host, port });

  await new Promise<void>((resolve, reject) => {
    mailHandle.server.once('error', reject);
    mailHandle.server.listen(mailHandle.port, mailHandle.host, () => resolve());
  });

  upsertManagedProcessState({
    name: 'connect-mail',
    processType: 'mail',
    pid: process.pid,
    status: 'running',
  });

  recordMailEvent({
    eventType: 'config',
    summary: `SMTP capture server started on ${mailHandle.host}:${mailHandle.port} (auth=${settings.authMode}, tls=${settings.tlsMode})`,
  });

  console.log(`[connect-mail] SMTP capture listening on ${mailHandle.host}:${mailHandle.port}`);

  const shutdown = async (signal: string) => {
    console.log(`[connect-mail] received ${signal}, draining SMTP connections...`);
    upsertManagedProcessState({
      name: 'connect-mail',
      processType: 'mail',
      pid: null,
      status: 'stopped',
    });
    await mailHandle.close();
    process.exit(0);
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err) => {
  recordMailEvent({
    eventType: 'error',
    severity: 'error',
    summary: `connect-mail fatal startup error: ${(err as Error).message}`,
  });
  console.error('[connect-mail] fatal startup error:', err);
  process.exit(1);
});
