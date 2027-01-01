import crypto from 'node:crypto';
import { and, desc, eq, gte } from 'drizzle-orm';
import nodemailer from 'nodemailer';
import { ensureDatabaseReady } from '@/server/database/migrate';
import {
  notificationChannels,
  notificationDeliveries,
  notificationRules,
  notifications,
} from '@/server/database/schema';
import { decryptSecret } from '@/server/encryption/service';

export function createNotification(params: {
  title: string;
  message: string;
  severity?: 'info' | 'success' | 'warning' | 'error';
  category?: string;
  resourceType?: string | null;
  resourceId?: string | null;
  dedupKey?: string | null;
  cooldownSeconds?: number;
}): string | null {
  const { db } = ensureDatabaseReady();

  if (params.dedupKey) {
    const cooldownMs = (params.cooldownSeconds ?? 300) * 1000;
    const cutoff = new Date(Date.now() - cooldownMs).toISOString();
    const recent = db
      .select()
      .from(notifications)
      .where(
        and(
          eq(notifications.dedupKey, params.dedupKey),
          gte(notifications.createdAt, cutoff),
        ),
      )
      .orderBy(desc(notifications.createdAt))
      .limit(1)
      .get();
    if (recent) return null;
  }

  const id = crypto.randomUUID();
  db.insert(notifications)
    .values({
      id,
      title: params.title,
      message: params.message,
      severity: params.severity ?? 'info',
      category: params.category ?? 'system',
      resourceType: params.resourceType ?? null,
      resourceId: params.resourceId ?? null,
      dedupKey: params.dedupKey ?? null,
    })
    .run();

  return id;
}

export async function dispatchNotificationRules(eventType: string, notificationId: string, payload: { title: string; message: string; severity: string }): Promise<void> {
  const { db } = ensureDatabaseReady();
  const rules = db
    .select()
    .from(notificationRules)
    .where(and(eq(notificationRules.eventType, eventType), eq(notificationRules.enabled, true)))
    .all();

  for (const rule of rules) {
    const channel = db
      .select()
      .from(notificationChannels)
      .where(and(eq(notificationChannels.id, rule.channelId), eq(notificationChannels.enabled, true)))
      .get();
    if (!channel) continue;

    const deliveryId = crypto.randomUUID();
    try {
      const cfgJson = decryptSecret(channel.encryptedConfig, {
        aad: `notification_channels:${channel.id}`,
      });
      const cfg = JSON.parse(cfgJson) as Record<string, unknown>;

      if (channel.channelType === 'webhook' && typeof cfg.url === 'string') {
        const res = await fetch(cfg.url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ eventType, ...payload, timestamp: new Date().toISOString() }),
          signal: AbortSignal.timeout(8000),
        });
        if (!res.ok) throw new Error(`Webhook returned HTTP ${res.status}`);
      } else if (channel.channelType === 'smtp' && typeof cfg.host === 'string') {
        const transport = nodemailer.createTransport({
          host: cfg.host,
          port: Number(cfg.port || 587),
          secure: Boolean(cfg.secure),
          auth:
            cfg.user && cfg.pass
              ? { user: String(cfg.user), pass: String(cfg.pass) }
              : undefined,
        });
        await transport.sendMail({
          from: String(cfg.from || 'hostqubix@localhost'),
          to: String(cfg.to),
          subject: `[HostQubix Connect] ${payload.title}`,
          text: payload.message,
        });
      }

      db.insert(notificationDeliveries)
        .values({
          id: deliveryId,
          notificationId,
          channelId: channel.id,
          status: 'sent',
          attempts: 1,
          sentAt: new Date().toISOString(),
        })
        .run();
    } catch (err) {
      db.insert(notificationDeliveries)
        .values({
          id: deliveryId,
          notificationId,
          channelId: channel.id,
          status: 'failed',
          attempts: 1,
          errorMessage: (err as Error).message,
        })
        .run();
    }
  }
}
