import { z } from 'zod';
import { jsonError, jsonOk, requireAuth } from '@/server/auth/http';
import { bulkMailAction, getMailStats } from '@/server/mail/storage';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const tagBodySchema = z.object({
  messageIds: z.array(z.string().min(1).max(128)).min(1).max(500),
  tag: z.string().trim().min(1).max(40),
  action: z.enum(['add', 'remove']).default('add'),
});

export async function GET(req: Request) {
  const auth = requireAuth(req, { permission: 'traffic.metadata.view', checkCsrf: false });
  if (!auth.ok) return auth.response;
  const stats = getMailStats();
  return jsonOk({ tags: stats.tags });
}

export async function POST(req: Request) {
  const auth = requireAuth(req, { permission: 'projects.execute' });
  if (!auth.ok) return auth.response;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return jsonError('INVALID_JSON', 'Request body must be valid JSON.', 400);
  }

  const parsed = tagBodySchema.safeParse(body);
  if (!parsed.success) {
    return jsonError('VALIDATION_ERROR', 'Invalid tag payload.', 400, parsed.error.flatten());
  }

  const res = bulkMailAction({
    action: parsed.data.action === 'add' ? 'add_tag' : 'remove_tag',
    ids: parsed.data.messageIds,
    tag: parsed.data.tag,
  });
  return jsonOk(res);
}
