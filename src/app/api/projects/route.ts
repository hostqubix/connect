import crypto from 'node:crypto';
import { desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { jsonError, jsonOk, requireAuth } from '@/server/auth/http';
import { ensureDatabaseReady } from '@/server/database/migrate';
import {
  projectEnvironmentVariables,
  projectProcesses,
  projectProcessLogs,
  projects,
  projectServices,
  projectTunnels,
} from '@/server/database/schema';
import { encryptSecret } from '@/server/encryption/service';
import { logAudit } from '@/server/logging/logger';
import { startProjectService, stopProjectService } from '@/server/processes/supervisor';
import { detectProjectDirectory } from '@/server/projects/detector';
import { commandBinarySchema } from '@/server/security/validation';

export const runtime = 'nodejs';

const detectSchema = z.object({ action: z.literal('detect'), directoryPath: z.string().min(1) });
const createSchema = z.object({
  action: z.literal('create'),
  name: z.string().trim().min(1).max(100),
  directoryPath: z.string().trim().min(1),
  description: z.string().trim().max(500).optional(),
  framework: z.string().trim().optional(),
  packageManager: z.string().trim().nullable().optional(),
  defaultPort: z.coerce.number().int().min(1).max(65535).nullable().optional(),
  services: z
    .array(
      z.object({
        name: z.string().trim().min(1),
        serviceType: z.string().default('web'),
        command: commandBinarySchema,
        args: z.array(z.string()).default([]),
        port: z.coerce.number().int().min(1).max(65535).nullable().optional(),
        protocol: z.enum(['http', 'https']).default('http'),
      }),
    )
    .default([]),
});
const controlSchema = z.object({
  action: z.enum(['start_service', 'stop_service', 'add_env']),
  serviceId: z.string().uuid().optional(),
  projectId: z.string().uuid().optional(),
  key: z.string().trim().min(1).optional(),
  value: z.string().optional(),
  isSecret: z.boolean().optional(),
});

export async function GET(req: Request) {
  const auth = requireAuth(req, { checkCsrf: false });
  if (!auth.ok) return auth.response;

  const { db } = ensureDatabaseReady();
  const url = new URL(req.url);
  const projectId = url.searchParams.get('id');

  if (projectId) {
    const project = db.select().from(projects).where(eq(projects.id, projectId)).get();
    if (!project) return jsonError('NOT_FOUND', 'Project not found.', 404);
    const services = db.select().from(projectServices).where(eq(projectServices.projectId, projectId)).all();
    const procs = db.select().from(projectProcesses).where(eq(projectProcesses.projectId, projectId)).all();
    const logs = db
      .select()
      .from(projectProcessLogs)
      .where(eq(projectProcessLogs.projectId, projectId))
      .orderBy(desc(projectProcessLogs.createdAt))
      .limit(100)
      .all();
    const envVars = db
      .select({
        id: projectEnvironmentVariables.id,
        key: projectEnvironmentVariables.key,
        isSecret: projectEnvironmentVariables.isSecret,
        valuePlain: projectEnvironmentVariables.valuePlain,
        serviceId: projectEnvironmentVariables.serviceId,
      })
      .from(projectEnvironmentVariables)
      .where(eq(projectEnvironmentVariables.projectId, projectId))
      .all();
    const tunnels = db.select().from(projectTunnels).where(eq(projectTunnels.projectId, projectId)).all();

    return jsonOk({
      project,
      services: services.map((s) => ({
        ...s,
        args: JSON.parse(s.argsJson || '[]'),
        process: procs.find((p) => p.serviceId === s.id) ?? null,
      })),
      logs,
      envVars: envVars.map((e) => ({
        ...e,
        valuePlain: e.isSecret ? '[REDACTED]' : e.valuePlain,
      })),
      tunnels,
    });
  }

  const allProjects = db.select().from(projects).orderBy(desc(projects.createdAt)).all();
  const allServices = db.select().from(projectServices).all();
  const allProcs = db.select().from(projectProcesses).all();

  return jsonOk({
    projects: allProjects.map((p) => {
      const svcs = allServices.filter((s) => s.projectId === p.id);
      const procs = allProcs.filter((pr) => pr.projectId === p.id);
      return {
        ...p,
        serviceCount: svcs.length,
        runningServiceCount: procs.filter((pr) => pr.status === 'running').length,
        services: svcs.map((s) => ({
          ...s,
          args: JSON.parse(s.argsJson || '[]'),
          process: procs.find((pr) => pr.serviceId === s.id) ?? null,
        })),
      };
    }),
  });
}

export async function POST(req: Request) {
  const auth = requireAuth(req, { permission: 'projects.execute' });
  if (!auth.ok) return auth.response;

  const raw = await req.json().catch(() => null);
  if (!raw || typeof raw !== 'object') {
    return jsonError('VALIDATION_ERROR', 'Invalid JSON body.', 400);
  }

  const action = (raw as { action?: string }).action;

  if (action === 'detect') {
    const parsed = detectSchema.safeParse(raw);
    if (!parsed.success) return jsonError('VALIDATION_ERROR', 'directoryPath required.', 400);
    try {
      const info = detectProjectDirectory(parsed.data.directoryPath);
      return jsonOk(info);
    } catch (err) {
      return jsonError('DETECT_FAILED', (err as Error).message, 400);
    }
  }

  if (action === 'create') {
    const parsed = createSchema.safeParse(raw);
    if (!parsed.success) {
      return jsonError('VALIDATION_ERROR', parsed.error.issues[0]?.message || 'Invalid project data.', 400);
    }
    const { db } = ensureDatabaseReady();
    let detected;
    try {
      detected = detectProjectDirectory(parsed.data.directoryPath);
    } catch (err) {
      return jsonError('INVALID_DIRECTORY', (err as Error).message, 400);
    }

    const id = crypto.randomUUID();
    const slug = `${parsed.data.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${id.slice(0, 6)}`;

    try {
      db.insert(projects)
        .values({
          id,
          name: parsed.data.name,
          slug,
          description: parsed.data.description ?? null,
          directoryPath: detected.directoryPath,
          framework: parsed.data.framework || detected.framework,
          packageManager: parsed.data.packageManager ?? detected.packageManager,
          defaultPort: parsed.data.defaultPort ?? detected.defaultPort,
          detectedMetadataJson: JSON.stringify({
            detectedFiles: detected.detectedFiles,
            availableScripts: detected.availableScripts,
            hasDocker: detected.hasDocker,
          }),
        })
        .run();

      for (let i = 0; i < parsed.data.services.length; i++) {
        const s = parsed.data.services[i]!;
        db.insert(projectServices)
          .values({
            id: crypto.randomUUID(),
            projectId: id,
            name: s.name,
            serviceType: s.serviceType,
            command: s.command,
            argsJson: JSON.stringify(s.args),
            protocol: s.protocol,
            port: s.port ?? null,
            startupOrder: i,
          })
          .run();
      }
    } catch (err) {
      return jsonError('PROJECT_CREATE_FAILED', (err as Error).message, 409);
    }

    logAudit({
      userId: auth.session.user.id,
      action: 'project.created',
      resourceType: 'project',
      resourceId: id,
      metadata: { name: parsed.data.name, framework: detected.framework },
    });

    return jsonOk({ id, slug }, {}, 201);
  }

  const parsedCtrl = controlSchema.safeParse(raw);
  if (!parsedCtrl.success) {
    return jsonError('VALIDATION_ERROR', 'Invalid project action.', 400);
  }

  try {
    if (parsedCtrl.data.action === 'start_service' && parsedCtrl.data.serviceId) {
      const started = startProjectService(parsedCtrl.data.serviceId);
      return jsonOk(started);
    }
    if (parsedCtrl.data.action === 'stop_service' && parsedCtrl.data.serviceId) {
      stopProjectService(parsedCtrl.data.serviceId);
      return jsonOk({ stopped: true });
    }
    if (parsedCtrl.data.action === 'add_env' && parsedCtrl.data.projectId && parsedCtrl.data.key) {
      const { db } = ensureDatabaseReady();
      const isSecret = Boolean(parsedCtrl.data.isSecret);
      const val = parsedCtrl.data.value ?? '';
      db.insert(projectEnvironmentVariables)
        .values({
          id: crypto.randomUUID(),
          projectId: parsedCtrl.data.projectId,
          key: parsedCtrl.data.key,
          isSecret,
          valuePlain: isSecret ? null : val,
          valueEncrypted: isSecret
            ? encryptSecret(val, { aad: `project_env:${parsedCtrl.data.projectId}:${parsedCtrl.data.key}` })
            : null,
        })
        .run();
      return jsonOk({ saved: true }, {}, 201);
    }
  } catch (err) {
    return jsonError('PROJECT_ACTION_FAILED', (err as Error).message, 400);
  }

  return jsonError('INVALID_ACTION', 'Unsupported action.', 400);
}

export async function DELETE(req: Request) {
  const auth = requireAuth(req, { permission: 'projects.execute' });
  if (!auth.ok) return auth.response;

  const parsed = z.object({ projectId: z.string().uuid() }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError('VALIDATION_ERROR', 'Valid projectId required.', 400);

  const { db } = ensureDatabaseReady();
  const svcs = db.select().from(projectServices).where(eq(projectServices.projectId, parsed.data.projectId)).all();
  for (const s of svcs) {
    stopProjectService(s.id);
  }
  db.delete(projects).where(eq(projects.id, parsed.data.projectId)).run();
  return jsonOk({ deleted: true });
}
