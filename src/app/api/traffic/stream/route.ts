import { and, asc, eq, gt, isNull, or } from 'drizzle-orm';
import { getSessionFromRequest, requireAuth } from '@/server/auth/http';
import { hasPermission } from '@/server/auth/service';
import { ensureDatabaseReady } from '@/server/database/migrate';
import { trafficRequests } from '@/server/database/schema';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const auth = requireAuth(req, { permission: 'traffic.metadata.view', checkCsrf: false });
  if (!auth.ok) return auth.response;

  const tunnelIdParam = new URL(req.url).searchParams.get('tunnelId');
  const encoder = new TextEncoder();
  let lastSeenCreatedAt = new Date(Date.now() - 5000).toISOString();
  let lastSeenId = '';
  let closed = false;

  const stream = new ReadableStream({
    start(controller) {
      const send = (event: string, data: unknown) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        } catch {
          closed = true;
        }
      };

      const closeStream = (timer: NodeJS.Timeout) => {
        if (closed) return;
        closed = true;
        clearInterval(timer);
        try {
          controller.close();
        } catch {
          // ignore
        }
      };

      send('connected', { timestamp: new Date().toISOString() });

      const timer = setInterval(() => {
        if (closed) {
          clearInterval(timer);
          return;
        }

        // Revalidate session authorization on every tick so revoked/expired sessions stop receiving traffic
        const currentSession = getSessionFromRequest(req);
        if (!currentSession || !hasPermission(currentSession.user, 'traffic.metadata.view')) {
          send('unauthorized', { message: 'Session expired or permission revoked.' });
          closeStream(timer);
          return;
        }

        try {
          const { db } = ensureDatabaseReady();
          // Ascending cursor pagination on (createdAt, id) prevents skipping events during bursts
          const cursorFilter = lastSeenId
            ? or(
                gt(trafficRequests.createdAt, lastSeenCreatedAt),
                and(eq(trafficRequests.createdAt, lastSeenCreatedAt), gt(trafficRequests.id, lastSeenId)),
              )
            : gt(trafficRequests.createdAt, lastSeenCreatedAt);

          const tunnelFilter =
            tunnelIdParam && tunnelIdParam !== 'all'
              ? tunnelIdParam === 'unmatched'
                ? isNull(trafficRequests.tunnelId)
                : eq(trafficRequests.tunnelId, tunnelIdParam)
              : undefined;

          const rows = db
            .select({
              id: trafficRequests.id,
              tunnelId: trafficRequests.tunnelId,
              method: trafficRequests.method,
              hostname: trafficRequests.hostname,
              path: trafficRequests.path,
              responseStatus: trafficRequests.responseStatus,
              totalDurationMs: trafficRequests.totalDurationMs,
              requestSizeBytes: trafficRequests.requestSizeBytes,
              responseSizeBytes: trafficRequests.responseSizeBytes,
              status: trafficRequests.status,
              createdAt: trafficRequests.createdAt,
            })
            .from(trafficRequests)
            .where(tunnelFilter ? and(cursorFilter, tunnelFilter) : cursorFilter)
            .orderBy(asc(trafficRequests.createdAt), asc(trafficRequests.id))
            .limit(50)
            .all();

          if (rows.length > 0) {
            const newest = rows[rows.length - 1]!;
            lastSeenCreatedAt = newest.createdAt;
            lastSeenId = newest.id;
            send('requests', rows);
          } else {
            send('ping', { ts: Date.now() });
          }
        } catch {
          // ignore transient SQLite lock
        }
      }, 1500);

      req.signal.addEventListener('abort', () => closeStream(timer));
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    },
  });
}
