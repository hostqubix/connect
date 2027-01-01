import crypto from 'node:crypto';
import { desc, eq } from 'drizzle-orm';
import QRCode from 'qrcode';
import { z } from 'zod';
import { jsonError, jsonOk, requireAuth } from '@/server/auth/http';
import {
  reconcileConnectorStates,
  startQuickTunnel,
  stopQuickTunnel,
} from '@/server/cloudflared/manager';
import { ensureDatabaseReady } from '@/server/database/migrate';
import { quickTunnels } from '@/server/database/schema';
import { safeHttpUrlSchema } from '@/server/security/validation';

export const runtime = 'nodejs';

const createSchema = z.object({
  action: z.literal('create'),
  name: z.string().trim().min(1).max(80),
  targetUrl: safeHttpUrlSchema,
  autoStart: z.boolean().default(true),
  expiresInMinutes: z.coerce.number().int().min(5).max(1440).optional(),
});

const controlSchema = z.object({
  action: z.enum(['start', 'stop', 'restart']),
  id: z.string().uuid(),
});

export async function GET(req: Request) {
  const auth = requireAuth(req, { checkCsrf: false });
  if (!auth.ok) return auth.response;

  reconcileConnectorStates();
  const { db } = ensureDatabaseReady();
  const rows = db.select().from(quickTunnels).orderBy(desc(quickTunnels.createdAt)).all();

  const withQr = await Promise.all(
    rows.map(async (r) => ({
      ...r,
      qrDataUrl: r.publicUrl ? await QRCode.toDataURL(r.publicUrl, { width: 180, margin: 1 }).catch(() => null) : null,
    })),
  );

  return jsonOk({ quickTunnels: withQr });
}

export async function POST(req: Request) {
  const auth = requireAuth(req, { permission: 'cloudflare.tunnels.manage' });
  if (!auth.ok) return auth.response;

  const raw = await req.json().catch(() => null);
  const action = (raw as { action?: string } | null)?.action;

  if (action === 'create') {
    const parsed = createSchema.safeParse(raw);
    if (!parsed.success) {
      return jsonError('VALIDATION_ERROR', parsed.error.issues[0]?.message || 'Invalid Quick Tunnel input.', 400);
    }
    const { db } = ensureDatabaseReady();
    const id = crypto.randomUUID();
    const expiresAt = parsed.data.expiresInMinutes
      ? new Date(Date.now() + parsed.data.expiresInMinutes * 60_000).toISOString()
      : null;

    db.insert(quickTunnels)
      .values({
        id,
        name: parsed.data.name,
        targetUrl: parsed.data.targetUrl,
        status: 'stopped',
        expiresAt,
      })
      .run();

    if (parsed.data.autoStart) {
      try {
        startQuickTunnel(id);
      } catch (err) {
        return jsonError('QUICK_TUNNEL_START_FAILED', (err as Error).message, 500, { id });
      }
    }

    return jsonOk({ id }, {}, 201);
  }

  const parsedCtrl = controlSchema.safeParse(raw);
  if (!parsedCtrl.success) {
    return jsonError('VALIDATION_ERROR', 'Invalid Quick Tunnel action.', 400);
  }

  try {
    if (parsedCtrl.data.action === 'start') {
      return jsonOk(startQuickTunnel(parsedCtrl.data.id));
    }
    if (parsedCtrl.data.action === 'stop') {
      stopQuickTunnel(parsedCtrl.data.id);
      return jsonOk({ stopped: true });
    }
    stopQuickTunnel(parsedCtrl.data.id);
    return jsonOk(startQuickTunnel(parsedCtrl.data.id));
  } catch (err) {
    return jsonError('QUICK_TUNNEL_ERROR', (err as Error).message, 400);
  }
}

export async function DELETE(req: Request) {
  const auth = requireAuth(req, { permission: 'cloudflare.tunnels.manage' });
  if (!auth.ok) return auth.response;

  const parsed = z.object({ id: z.string().uuid() }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError('VALIDATION_ERROR', 'Valid id required.', 400);

  stopQuickTunnel(parsed.data.id);
  const { db } = ensureDatabaseReady();
  db.delete(quickTunnels).where(eq(quickTunnels.id, parsed.data.id)).run();
  return jsonOk({ deleted: true });
}
