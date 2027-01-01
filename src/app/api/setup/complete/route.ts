import { z } from 'zod';
import {
  getRequestClientIp,
  jsonError,
  jsonOk,
  setAuthCookies,
  validateLocalRequestHeaders,
} from '@/server/auth/http';
import { completeInitialSetup, getSetupStatus } from '@/server/auth/setup';

export const runtime = 'nodejs';

const setupSchema = z
  .object({
    fullName: z.string().trim().min(2).max(100),
    email: z.string().trim().email().max(255),
    password: z.string().min(10).max(256),
    confirmPassword: z.string(),
    appName: z.string().trim().min(2).max(80).optional(),
    timezone: z.string().trim().max(64).optional(),
    theme: z.enum(['light', 'dark', 'system']).optional(),
    dashboardPort: z.coerce.number().int().min(1024).max(65535).optional(),
    logRetentionDays: z.coerce.number().int().min(1).max(3650).optional(),
    autoStart: z.boolean().optional(),
    defaultMonitoringIntervalSeconds: z.coerce.number().int().min(15).max(3600).optional(),
  })
  .refine((d) => d.password === d.confirmPassword, {
    message: 'Passwords do not match.',
    path: ['confirmPassword'],
  });

export async function POST(req: Request) {
  const headerCheck = validateLocalRequestHeaders(req);
  if (!headerCheck.ok) return headerCheck.response;

  const status = getSetupStatus();
  if (status.completed) {
    return jsonError(
      'SETUP_ALREADY_COMPLETED',
      'Initial setup has already been completed and cannot be rerun.',
      403,
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return jsonError('INVALID_JSON', 'Request body must be valid JSON.', 400);
  }

  const parsed = setupSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError(
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message || 'Invalid setup data.',
      400,
      parsed.error.flatten(),
    );
  }

  try {
    const result = await completeInitialSetup({
      ...parsed.data,
      ipAddress: getRequestClientIp(req),
      userAgent: req.headers.get('user-agent'),
    });

    const response = jsonOk(
      {
        user: result.user,
        recoveryCodes: result.recoveryCodes,
        encryptionKeyId: result.keyId,
        encryptionKeySource: result.keySource,
      },
      {},
      201,
    );
    setAuthCookies(response, result.sessionToken, result.csrfToken, result.expiresAt, req);
    return response;
  } catch (err) {
    return jsonError('SETUP_FAILED', (err as Error).message, 400);
  }
}
