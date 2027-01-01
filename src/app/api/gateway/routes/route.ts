import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { DEFAULT_GATEWAY_PORT, DEFAULT_HOST } from '@/config/constants';
import { jsonError, jsonOk, requireAuth } from '@/server/auth/http';
import { hashPassword } from '@/server/auth/password';
import { ensureDatabaseReady } from '@/server/database/migrate';
import {
  endpointProtectionRules,
  gatewayEvents,
  gatewayInstances,
  gatewayRoutes,
  temporaryAccessLinks,
  trafficCapturePolicies,
} from '@/server/database/schema';
import { generateRandomToken, sha256Hex } from '@/server/encryption/service';
import { logAudit } from '@/server/logging/logger';
import { isPidAlive, terminatePidGracefully } from '@/server/platforms';
import { hostnameSchema, safeHttpUrlSchema } from '@/server/security/validation';
import { getAppPaths } from '@/server/storage/paths';

export const runtime = 'nodejs';

const routeSchema = z.object({
  action: z.literal('create_route'),
  publicHostname: hostnameSchema,
  pathPattern: z.string().trim().default('/'),
  originUrl: safeHttpUrlSchema,
  capturePolicyId: z.string().optional(),
  trafficLoggingEnabled: z.boolean().default(true),
  websocketEnabled: z.boolean().default(true),
  preserveHostHeader: z.boolean().default(true),
  verifyOriginTls: z.boolean().default(true),
  tunnelId: z.string().uuid().optional(),
  projectId: z.string().uuid().optional(),
});

const policySchema = z.object({
  action: z.literal('update_policy'),
  id: z.string(),
  mode: z.enum([
    'disabled',
    'metadata_only',
    'metadata_and_headers',
    'request_body',
    'response_body',
    'request_and_response',
  ]),
  maxRequestBodyBytes: z.coerce.number().int().min(1024).max(1048576).default(65536),
  maxResponseBodyBytes: z.coerce.number().int().min(1024).max(1048576).default(65536),
  anonymizeClientIp: z.boolean().default(false),
  errorOnlyPayloads: z.boolean().default(false),
});

export async function GET(req: Request) {
  const auth = requireAuth(req, { checkCsrf: false });
  if (!auth.ok) return auth.response;

  const { db } = ensureDatabaseReady();
  const instance = db.select().from(gatewayInstances).where(eq(gatewayInstances.id, 'gateway_primary')).get();
  const routes = db.select().from(gatewayRoutes).all();
  const policies = db.select().from(trafficCapturePolicies).all();
  const protectionRules = db
    .select({
      id: endpointProtectionRules.id,
      publicHostname: endpointProtectionRules.publicHostname,
      protectionType: endpointProtectionRules.protectionType,
      enabled: endpointProtectionRules.enabled,
      username: endpointProtectionRules.username,
      ipAllowlistJson: endpointProtectionRules.ipAllowlistJson,
      rateLimitPerMinute: endpointProtectionRules.rateLimitPerMinute,
      expiresAt: endpointProtectionRules.expiresAt,
      createdAt: endpointProtectionRules.createdAt,
    })
    .from(endpointProtectionRules)
    .all();

  return jsonOk({
    instance: instance ?? {
      status: 'stopped',
      listenHost: process.env.HOSTQUBIX_HOST || DEFAULT_HOST,
      listenPort: Number(process.env.HOSTQUBIX_GATEWAY_PORT || DEFAULT_GATEWAY_PORT),
    },
    routes,
    policies,
    protectionRules,
  });
}

export async function POST(req: Request) {
  const auth = requireAuth(req, { permission: 'processes.manage' });
  if (!auth.ok) return auth.response;

  const raw = await req.json().catch(() => null);
  const action = (raw as { action?: string } | null)?.action;
  const { db } = ensureDatabaseReady();

  if (action === 'restart_gateway') {
    const paths = getAppPaths();
    const gwHost = process.env.HOSTQUBIX_HOST || DEFAULT_HOST;
    const gwPort = Number(process.env.HOSTQUBIX_GATEWAY_PORT || DEFAULT_GATEWAY_PORT);
    const pm2Bin = path.resolve(
      process.cwd(),
      'node_modules',
      '.bin',
      process.platform === 'win32' ? 'pm2.cmd' : 'pm2',
    );

    let method = 'direct';
    let restarted = false;

    // 1. Prefer isolated PM2 restart when connect-gateway is PM2-managed
    if (fs.existsSync(pm2Bin) && fs.existsSync(paths.pm2Home)) {
      for (const procName of ['connect-gateway', 'hostqubix-gateway']) {
        const res = spawnSync(pm2Bin, ['restart', procName], {
          env: { ...process.env, PM2_HOME: paths.pm2Home },
          stdio: 'ignore',
          timeout: 10000,
        });
        if (res.status === 0) {
          method = `pm2:${procName}`;
          restarted = true;
          break;
        }
      }
    }

    // 2. Fallback: gracefully stop current gateway PID and start a fresh instance
    if (!restarted) {
      const existing = db
        .select()
        .from(gatewayInstances)
        .where(eq(gatewayInstances.id, 'gateway_primary'))
        .get();
      if (existing?.pid && isPidAlive(existing.pid)) {
        terminatePidGracefully(existing.pid, false);
        await new Promise((r) => setTimeout(r, 600));
        if (isPidAlive(existing.pid)) {
          terminatePidGracefully(existing.pid, true);
          await new Promise((r) => setTimeout(r, 200));
        }
      }

      const distScript = path.resolve(process.cwd(), 'dist', 'processes', 'gateway.js');
      const tsxBin = path.resolve(
        process.cwd(),
        'node_modules',
        '.bin',
        process.platform === 'win32' ? 'tsx.cmd' : 'tsx',
      );
      const sharedEnv = {
        ...process.env,
        CONNECT_DATA_DIR: paths.root,
        HOSTQUBIX_DATA_DIR: paths.root,
        HOSTQUBIX_HOST: gwHost,
        HOSTQUBIX_GATEWAY_PORT: String(gwPort),
      };

      if (fs.existsSync(distScript)) {
        const child = spawn(process.execPath, [distScript], {
          env: sharedEnv,
          detached: true,
          shell: false,
          stdio: 'ignore',
        });
        child.unref();
        method = 'direct:dist';
        restarted = true;
      } else if (fs.existsSync(tsxBin)) {
        const child = spawn(tsxBin, ['processes/gateway.ts'], {
          env: sharedEnv,
          detached: true,
          shell: false,
          stdio: 'ignore',
        });
        child.unref();
        method = 'direct:tsx';
        restarted = true;
      }
    }

    if (!restarted) {
      return jsonError(
        'GATEWAY_RESTART_FAILED',
        'Could not locate PM2 process or gateway entrypoint (dist/processes/gateway.js).',
        500,
      );
    }

    // Wait briefly for listener readiness
    const reachable = await new Promise<boolean>((resolve) => {
      let attempts = 0;
      const check = () => {
        attempts += 1;
        const sock = net.createConnection({ host: gwHost, port: gwPort });
        sock.setTimeout(400);
        sock.on('connect', () => {
          sock.destroy();
          resolve(true);
        });
        const retry = () => {
          sock.destroy();
          if (attempts >= 12) resolve(false);
          else setTimeout(check, 250);
        };
        sock.on('error', retry);
        sock.on('timeout', retry);
      };
      setTimeout(check, 300);
    });

    db.insert(gatewayEvents)
      .values({
        id: crypto.randomUUID(),
        gatewayInstanceId: 'gateway_primary',
        eventType: 'restart',
        message: `Gateway restarted via ${method} (${reachable ? 'reachable' : 'starting'}).`,
      })
      .run();

    logAudit({
      userId: auth.session.user.id,
      action: 'gateway.restarted',
      resourceType: 'gateway',
      resourceId: 'gateway_primary',
      metadata: { method, reachable },
    });

    return jsonOk({ restarted: true, method, reachable });
  }

  if (action === 'create_route') {
    const parsed = routeSchema.safeParse(raw);
    if (!parsed.success) {
      return jsonError('VALIDATION_ERROR', parsed.error.issues[0]?.message || 'Invalid route.', 400);
    }
    const origin = new URL(parsed.data.originUrl);
    const id = crypto.randomUUID();
    const gwHost = process.env.HOSTQUBIX_HOST || DEFAULT_HOST;
    const gwPort = Number(process.env.HOSTQUBIX_GATEWAY_PORT || DEFAULT_GATEWAY_PORT);

    db.insert(gatewayRoutes)
      .values({
        id,
        publicHostname: parsed.data.publicHostname,
        pathPattern: parsed.data.pathPattern || '/',
        originUrl: parsed.data.originUrl,
        originProtocol: origin.protocol.replace(':', ''),
        originHost: origin.hostname,
        originPort: Number(origin.port) || (origin.protocol === 'https:' ? 443 : 80),
        gatewayListener: `${gwHost}:${gwPort}`,
        capturePolicyId: parsed.data.capturePolicyId ?? 'policy_default',
        trafficLoggingEnabled: parsed.data.trafficLoggingEnabled,
        websocketEnabled: parsed.data.websocketEnabled,
        preserveHostHeader: parsed.data.preserveHostHeader,
        verifyOriginTls: parsed.data.verifyOriginTls,
        tunnelId: parsed.data.tunnelId ?? null,
        projectId: parsed.data.projectId ?? null,
        enabled: true,
      })
      .run();
    return jsonOk({ id }, {}, 201);
  }

  if (action === 'update_policy') {
    const parsed = policySchema.safeParse(raw);
    if (!parsed.success) return jsonError('VALIDATION_ERROR', 'Invalid capture policy.', 400);
    db.update(trafficCapturePolicies)
      .set({
        mode: parsed.data.mode,
        maxRequestBodyBytes: parsed.data.maxRequestBodyBytes,
        maxResponseBodyBytes: parsed.data.maxResponseBodyBytes,
        anonymizeClientIp: parsed.data.anonymizeClientIp,
        errorOnlyPayloads: parsed.data.errorOnlyPayloads,
        updatedAt: new Date().toISOString(),
      })
      .where(eq(trafficCapturePolicies.id, parsed.data.id))
      .run();
    return jsonOk({ updated: true });
  }

  if (action === 'create_protection') {
    const p = z
      .object({
        publicHostname: hostnameSchema,
        protectionType: z.enum(['basic_auth', 'ip_allowlist', 'rate_limit']),
        username: z.string().optional(),
        password: z.string().optional(),
        ipAllowlist: z.array(z.string()).optional(),
        rateLimitPerMinute: z.coerce.number().int().min(1).max(10000).optional(),
      })
      .safeParse(raw);
    if (!p.success) return jsonError('VALIDATION_ERROR', 'Invalid protection rule.', 400);

    const id = crypto.randomUUID();
    const passwordHash =
      p.data.protectionType === 'basic_auth' && p.data.password
        ? await hashPassword(p.data.password)
        : null;

    db.insert(endpointProtectionRules)
      .values({
        id,
        publicHostname: p.data.publicHostname,
        protectionType: p.data.protectionType,
        username: p.data.username ?? null,
        passwordHash,
        ipAllowlistJson: JSON.stringify(p.data.ipAllowlist ?? []),
        rateLimitPerMinute: p.data.rateLimitPerMinute ?? null,
        enabled: true,
      })
      .run();
    return jsonOk({ id }, {}, 201);
  }

  if (action === 'create_temp_link') {
    const p = z
      .object({
        publicHostname: hostnameSchema,
        label: z.string().max(100).optional(),
        expiresInMinutes: z.coerce.number().int().min(5).max(10080).default(60),
        maxUses: z.coerce.number().int().min(1).max(1000).optional(),
      })
      .safeParse(raw);
    if (!p.success) return jsonError('VALIDATION_ERROR', 'Invalid temporary link config.', 400);

    const token = generateRandomToken(24);
    const id = crypto.randomUUID();
    const expiresAt = new Date(Date.now() + p.data.expiresInMinutes * 60_000).toISOString();
    db.insert(temporaryAccessLinks)
      .values({
        id,
        publicHostname: p.data.publicHostname,
        tokenHash: sha256Hex(token),
        label: p.data.label ?? null,
        maxUses: p.data.maxUses ?? null,
        expiresAt,
        createdBy: auth.session.user.id,
      })
      .run();
    return jsonOk({
      id,
      url: `https://${p.data.publicHostname}/?hqx_token=${encodeURIComponent(token)}`,
      expiresAt,
    });
  }

  return jsonError('INVALID_ACTION', 'Unsupported gateway action.', 400);
}

export async function DELETE(req: Request) {
  const auth = requireAuth(req, { permission: 'processes.manage' });
  if (!auth.ok) return auth.response;

  const parsed = z
    .object({ routeId: z.string().uuid().optional(), ruleId: z.string().uuid().optional() })
    .safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError('VALIDATION_ERROR', 'routeId or ruleId required.', 400);

  const { db } = ensureDatabaseReady();
  if (parsed.data.routeId) {
    db.delete(gatewayRoutes).where(eq(gatewayRoutes.id, parsed.data.routeId)).run();
  }
  if (parsed.data.ruleId) {
    db.delete(endpointProtectionRules).where(eq(endpointProtectionRules.id, parsed.data.ruleId)).run();
  }
  return jsonOk({ deleted: true });
}
