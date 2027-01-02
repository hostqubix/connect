import { jsonError, jsonOk, requireAuth } from '@/server/auth/http';
import { updateMailSettings } from '@/server/mail/settings';
import { recordMailEvent } from '@/server/mail/storage';
import { DEFAULT_CHAOS_CONFIG, mailChaosSchema } from '@/server/mail/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const auth = requireAuth(req, { permission: 'settings.manage' });
  if (!auth.ok) return auth.response;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return jsonError('INVALID_JSON', 'Request body must be valid JSON.', 400);
  }

  const raw = body as { reset?: boolean } & Record<string, unknown>;
  if (raw?.reset) {
    const res = updateMailSettings({ chaos: DEFAULT_CHAOS_CONFIG });
    recordMailEvent({ eventType: 'chaos', summary: 'Reset SMTP chaos simulation settings to defaults.' });
    return jsonOk({ chaos: res.settings.chaos });
  }

  const parsed = mailChaosSchema.partial().safeParse(body);
  if (!parsed.success) {
    return jsonError('VALIDATION_ERROR', 'Invalid chaos configuration.', 400, parsed.error.flatten());
  }

  const res = updateMailSettings({ chaos: parsed.data });
  recordMailEvent({
    eventType: 'chaos',
    summary: `Updated SMTP chaos simulation (enabled=${res.settings.chaos.enabled}, mode=${res.settings.chaos.errorMode}, delay=${res.settings.chaos.delayMs}ms)`,
  });
  return jsonOk({ chaos: res.settings.chaos });
}
