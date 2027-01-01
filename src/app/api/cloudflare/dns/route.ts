import crypto from 'node:crypto';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { jsonError, jsonOk, requireAuth } from '@/server/auth/http';
import { cloudflareRequest } from '@/server/cloudflare/client';
import { formatActionableCloudflareError } from '@/server/cloudflare/errors';
import { ensureDatabaseReady } from '@/server/database/migrate';
import { cloudflareZones, dnsRecords } from '@/server/database/schema';
import { logAudit } from '@/server/logging/logger';

export const runtime = 'nodejs';

const createDnsSchema = z.object({
  zoneId: z.string().uuid(),
  type: z.enum(['A', 'AAAA', 'CNAME', 'TXT', 'MX', 'SRV', 'CAA', 'NS']),
  name: z.string().trim().min(1).max(255),
  content: z.string().trim().min(1).max(2048),
  ttl: z.coerce.number().int().min(1).max(86400).default(1),
  proxied: z.boolean().default(false),
  priority: z.coerce.number().int().min(0).max(65535).optional(),
  comment: z.string().trim().max(500).optional(),
});

export async function GET(req: Request) {
  const auth = requireAuth(req, { checkCsrf: false });
  if (!auth.ok) return auth.response;

  const { db } = ensureDatabaseReady();
  const url = new URL(req.url);
  const zoneId = url.searchParams.get('zoneId');
  const records = zoneId
    ? db.select().from(dnsRecords).where(eq(dnsRecords.zoneId, zoneId)).all()
    : db.select().from(dnsRecords).all();

  return jsonOk({ records });
}

export async function POST(req: Request) {
  const auth = requireAuth(req, { permission: 'cloudflare.dns.manage' });
  if (!auth.ok) return auth.response;

  const parsed = createDnsSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return jsonError('VALIDATION_ERROR', parsed.error.issues[0]?.message || 'Invalid DNS record.', 400);
  }

  const { db } = ensureDatabaseReady();
  const zone = db.select().from(cloudflareZones).where(eq(cloudflareZones.id, parsed.data.zoneId)).get();
  if (!zone) return jsonError('ZONE_NOT_FOUND', 'Discovered zone not found.', 404);

  try {
    const res = await cloudflareRequest<{
      id: string;
      type: string;
      name: string;
      content: string;
      ttl: number;
      proxied?: boolean;
    }>({
      connectionId: zone.connectionId,
      cloudflareZoneId: zone.id,
      userId: auth.session.user.id,
      operation: 'dns_records.create',
      resourceType: 'dns_record',
      method: 'POST',
      endpoint: `/zones/${zone.remoteZoneId}/dns_records`,
      body: {
        type: parsed.data.type,
        name: parsed.data.name,
        content: parsed.data.content,
        ttl: parsed.data.ttl,
        proxied: parsed.data.proxied,
        ...(parsed.data.priority !== undefined ? { priority: parsed.data.priority } : {}),
        ...(parsed.data.comment ? { comment: parsed.data.comment } : {}),
      },
      source: 'web',
    });

    const localId = crypto.randomUUID();
    db.insert(dnsRecords)
      .values({
        id: localId,
        zoneId: zone.id,
        remoteRecordId: res.result.id,
        type: res.result.type,
        name: res.result.name,
        content: res.result.content,
        ttl: res.result.ttl,
        proxied: Boolean(res.result.proxied),
        priority: parsed.data.priority ?? null,
        comment: parsed.data.comment ?? null,
        managedByHostqubix: true,
        syncStatus: 'synced',
        lastSyncedAt: new Date().toISOString(),
      })
      .run();

    logAudit({
      userId: auth.session.user.id,
      action: 'cloudflare.dns.created',
      resourceType: 'dns_record',
      resourceId: localId,
      metadata: { name: res.result.name, type: res.result.type },
    });

    return jsonOk({ id: localId, remoteId: res.result.id }, {}, 201);
  } catch (err) {
    const actionable = formatActionableCloudflareError(err, {
      operation: 'dns_records.create',
      domainName: zone.name,
    });
    return jsonError('DNS_CREATE_FAILED', actionable.summary, actionable.httpStatus ?? 502, actionable);
  }
}

export async function DELETE(req: Request) {
  const auth = requireAuth(req, { permission: 'cloudflare.dns.manage' });
  if (!auth.ok) return auth.response;

  const parsed = z.object({ recordId: z.string().uuid() }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError('VALIDATION_ERROR', 'Valid recordId required.', 400);

  const { db } = ensureDatabaseReady();
  const rec = db.select().from(dnsRecords).where(eq(dnsRecords.id, parsed.data.recordId)).get();
  if (!rec) return jsonError('NOT_FOUND', 'DNS record not found.', 404);

  const zone = db.select().from(cloudflareZones).where(eq(cloudflareZones.id, rec.zoneId)).get();
  if (!zone) return jsonError('NOT_FOUND', 'Associated zone not found.', 404);

  try {
    await cloudflareRequest({
      connectionId: zone.connectionId,
      cloudflareZoneId: zone.id,
      userId: auth.session.user.id,
      operation: 'dns_records.delete',
      resourceType: 'dns_record',
      resourceId: rec.remoteRecordId,
      method: 'DELETE',
      endpoint: `/zones/${zone.remoteZoneId}/dns_records/${rec.remoteRecordId}`,
      source: 'web',
    });
    db.delete(dnsRecords).where(eq(dnsRecords.id, rec.id)).run();
    logAudit({
      userId: auth.session.user.id,
      action: 'cloudflare.dns.deleted',
      resourceType: 'dns_record',
      resourceId: rec.id,
    });
    return jsonOk({ deleted: true });
  } catch (err) {
    const actionable = formatActionableCloudflareError(err, {
      operation: 'dns_records.delete',
      domainName: zone.name,
    });
    return jsonError('DNS_DELETE_FAILED', actionable.summary, actionable.httpStatus ?? 502, actionable);
  }
}
