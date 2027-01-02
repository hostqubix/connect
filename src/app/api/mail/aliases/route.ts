import { jsonError, jsonOk, requireAuth } from '@/server/auth/http';
import { createMailAlias, listMailAliases } from '@/server/mail/routing';
import { recordMailEvent } from '@/server/mail/storage';
import { mailAliasCreateSchema } from '@/server/mail/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const auth = requireAuth(req, { permission: 'traffic.metadata.view', checkCsrf: false });
  if (!auth.ok) return auth.response;
  const domainId = new URL(req.url).searchParams.get('domainId') ?? undefined;
  return jsonOk({ aliases: listMailAliases(domainId) });
}

export async function POST(req: Request) {
  const auth = requireAuth(req, { permission: 'projects.execute' });
  if (!auth.ok) return auth.response;
  let body: unknown;
  try { body = await req.json(); } catch { return jsonError('INVALID_JSON', 'Invalid JSON body.', 400); }
  const parsed = mailAliasCreateSchema.safeParse(body);
  if (!parsed.success) return jsonError('VALIDATION_ERROR', 'Invalid alias configuration.', 400, parsed.error.flatten());
  try {
    const alias = createMailAlias(parsed.data);
    recordMailEvent({ eventType: 'alias', domainId: alias.domainId, mailboxId: alias.targetMailboxId, summary: `Created alias "${alias.address}" -> "${alias.targetMailboxAddress}"` });
    return jsonOk(alias, {}, 201);
  } catch (err) {
    return jsonError('ALIAS_ERROR', (err as Error).message, 409);
  }
}
