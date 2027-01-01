import crypto from 'node:crypto';
import { eq } from 'drizzle-orm';
import QRCode from 'qrcode';
import { z } from 'zod';
import { jsonError, jsonOk, requireAuth } from '@/server/auth/http';
import { verifyPassword } from '@/server/auth/password';
import { encryptTotpSecretForUser, generateRecoveryCodes } from '@/server/auth/service';
import { buildTotpUri, generateTotpSecret, verifyTotp } from '@/server/auth/totp';
import { ensureDatabaseReady } from '@/server/database/migrate';
import { twoFactorSettings, users } from '@/server/database/schema';
import { decryptSecret } from '@/server/encryption/service';
import { logAuthEvent } from '@/server/logging/logger';

export const runtime = 'nodejs';

export async function GET(req: Request) {
  const auth = requireAuth(req, { checkCsrf: false });
  if (!auth.ok) return auth.response;

  const { db } = ensureDatabaseReady();
  const row = db
    .select({
      enabled: twoFactorSettings.enabled,
      verifiedAt: twoFactorSettings.verifiedAt,
      updatedAt: twoFactorSettings.updatedAt,
    })
    .from(twoFactorSettings)
    .where(eq(twoFactorSettings.userId, auth.session.user.id))
    .get();

  return jsonOk({
    enabled: Boolean(row?.enabled),
    verifiedAt: row?.verifiedAt ?? null,
    pendingSetup: Boolean(row && !row.enabled),
  });
}

const bodySchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('begin_setup'),
    password: z.string().min(1),
  }),
  z.object({
    action: z.literal('confirm_enable'),
    code: z.string().trim().min(6).max(8),
  }),
  z.object({
    action: z.literal('disable'),
    password: z.string().min(1),
  }),
  z.object({
    action: z.literal('regenerate_recovery'),
    password: z.string().min(1),
  }),
]);

export async function POST(req: Request) {
  const auth = requireAuth(req);
  if (!auth.ok) return auth.response;

  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return jsonError('VALIDATION_ERROR', parsed.error.issues[0]?.message || 'Invalid 2FA request.', 400);
  }

  const { db } = ensureDatabaseReady();
  const userId = auth.session.user.id;
  const userRow = db.select().from(users).where(eq(users.id, userId)).get();
  if (!userRow) return jsonError('NOT_FOUND', 'User not found.', 404);

  if (parsed.data.action === 'begin_setup') {
    const ok = await verifyPassword(userRow.passwordHash, parsed.data.password);
    if (!ok) return jsonError('INVALID_PASSWORD', 'Current password is incorrect.', 401);

    const secret = generateTotpSecret();
    const encryptedSecret = encryptTotpSecretForUser(userId, secret);
    const otpauthUri = buildTotpUri(secret, userRow.email, 'Connect');
    const qrDataUrl = await QRCode.toDataURL(otpauthUri, { width: 200, margin: 1 });
    const now = new Date().toISOString();

    const existing = db.select().from(twoFactorSettings).where(eq(twoFactorSettings.userId, userId)).get();
    if (existing) {
      db.update(twoFactorSettings)
        .set({ encryptedSecret, enabled: false, lastUsedCounter: null, updatedAt: now })
        .where(eq(twoFactorSettings.id, existing.id))
        .run();
    } else {
      db.insert(twoFactorSettings)
        .values({
          id: crypto.randomUUID(),
          userId,
          encryptedSecret,
          enabled: false,
        })
        .run();
    }

    return jsonOk({ secret, otpauthUri, qrDataUrl });
  }

  if (parsed.data.action === 'confirm_enable') {
    const setting = db.select().from(twoFactorSettings).where(eq(twoFactorSettings.userId, userId)).get();
    if (!setting) return jsonError('NOT_FOUND', 'Start 2FA setup first.', 400);

    const secret = decryptSecret(setting.encryptedSecret, { aad: `two_factor_settings:${userId}` });
    const check = verifyTotp(secret, parsed.data.code);
    if (!check.valid) {
      return jsonError('INVALID_CODE', 'Invalid or expired authenticator code.', 400);
    }

    const now = new Date().toISOString();
    db.update(twoFactorSettings)
      .set({
        enabled: true,
        verifiedAt: now,
        lastUsedCounter: check.matchedCounter,
        updatedAt: now,
      })
      .where(eq(twoFactorSettings.id, setting.id))
      .run();

    const recoveryCodes = generateRecoveryCodes(userId, 8);
    logAuthEvent({ userId, email: userRow.email, eventType: '2fa_enabled' });
    return jsonOk({ enabled: true, recoveryCodes });
  }

  if (parsed.data.action === 'disable') {
    const ok = await verifyPassword(userRow.passwordHash, parsed.data.password);
    if (!ok) return jsonError('INVALID_PASSWORD', 'Current password is incorrect.', 401);

    db.delete(twoFactorSettings).where(eq(twoFactorSettings.userId, userId)).run();
    logAuthEvent({ userId, email: userRow.email, eventType: '2fa_disabled' });
    return jsonOk({ enabled: false });
  }

  // regenerate_recovery
  const ok = await verifyPassword(userRow.passwordHash, parsed.data.password);
  if (!ok) return jsonError('INVALID_PASSWORD', 'Current password is incorrect.', 401);
  const recoveryCodes = generateRecoveryCodes(userId, 8);
  logAuthEvent({ userId, email: userRow.email, eventType: 'recovery_codes_regenerated' });
  return jsonOk({ recoveryCodes });
}
