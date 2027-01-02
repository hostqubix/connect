import { jsonError, jsonOk, requireAuth } from '@/server/auth/http';
import { getMailSettings, updateMailSettings } from '@/server/mail/settings';
import { recordMailEvent } from '@/server/mail/storage';
import { mailSettingsPatchSchema } from '@/server/mail/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const auth = requireAuth(req, { permission: 'traffic.metadata.view', checkCsrf: false });
  if (!auth.ok) return auth.response;
  return jsonOk(getMailSettings());
}

export async function PATCH(req: Request) {
  const auth = requireAuth(req, { permission: 'settings.manage' });
  if (!auth.ok) return auth.response;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return jsonError('INVALID_JSON', 'Request body must be valid JSON.', 400);
  }

  const parsed = mailSettingsPatchSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError('VALIDATION_ERROR', 'Invalid mail settings.', 400, parsed.error.flatten());
  }

  const result = updateMailSettings(parsed.data);
  recordMailEvent({
    eventType: 'config',
    summary: `Updated mail settings${result.restartRequired ? ' (connect-mail restart recommended)' : ''}`,
  });
  return jsonOk(result);
}
