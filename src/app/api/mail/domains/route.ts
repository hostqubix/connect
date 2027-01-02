import { jsonError, jsonOk, requireAuth } from '@/server/auth/http';
import { createMailDomain, listMailDomains } from '@/server/mail/routing';
import { recordMailEvent } from '@/server/mail/storage';
import { mailDomainCreateSchema } from '@/server/mail/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const auth = requireAuth(req, { permission: 'traffic.metadata.view', checkCsrf: false });
  if (!auth.ok) return auth.response;
  return jsonOk({ domains: listMailDomains() });
}

export async function POST(req: Request) {
  const auth = requireAuth(req, { permission: 'projects.execute' });
  if (!auth.ok) return auth.response;

  let body: unknown;
  try { body = await req.json(); } catch { return jsonError('INVALID_JSON', 'Invalid JSON body.', 400); }

  const parsed = mailDomainCreateSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError('VALIDATION_ERROR', 'Invalid domain configuration.', 400, parsed.error.flatten());
  }

  try {
    const domain = createMailDomain(parsed.data);
    recordMailEvent({ eventType: 'domain', domainId: domain.id, summary: `Created local email domain "${domain.name}"` });
    return jsonOk(domain, {}, 201);
  } catch (err) {
    return jsonError('DOMAIN_EXISTS', (err as Error).message, 409);
  }
}
