import { z } from 'zod';
import { jsonError, jsonOk, requireAuth } from '@/server/auth/http';
import { deleteMailMessage, getMailMessageDetail, updateMailMessage } from '@/server/mail/storage';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const patchSchema = z.object({
  isRead: z.boolean().optional(),
  isStarred: z.boolean().optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
  projectId: z.string().max(128).nullable().optional(),
});

export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  const auth = requireAuth(req, { permission: 'traffic.metadata.view', checkCsrf: false });
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const allowRemoteImages = new URL(req.url).searchParams.get('allowRemoteImages') === '1';
  const detail = getMailMessageDetail(id, { allowRemoteImages });
  if (!detail) return jsonError('NOT_FOUND', 'Email message not found.', 404);
  return jsonOk(detail);
}

export async function PATCH(req: Request, context: { params: Promise<{ id: string }> }) {
  const auth = requireAuth(req, { permission: 'projects.execute' });
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return jsonError('INVALID_JSON', 'Request body must be valid JSON.', 400);
  }

  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError('VALIDATION_ERROR', 'Invalid message update payload.', 400, parsed.error.flatten());
  }

  const updated = updateMailMessage(id, parsed.data);
  if (!updated) return jsonError('NOT_FOUND', 'Email message not found.', 404);
  return jsonOk(updated);
}

export async function DELETE(req: Request, context: { params: Promise<{ id: string }> }) {
  const auth = requireAuth(req, { permission: 'logs.delete' });
  if (!auth.ok) return auth.response;

  const { id } = await context.params;
  const deleted = deleteMailMessage(id);
  if (!deleted) return jsonError('NOT_FOUND', 'Email message not found.', 404);
  return jsonOk({ deleted: true, id });
}
