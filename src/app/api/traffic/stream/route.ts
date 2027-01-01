import { desc, gt } from 'drizzle-orm';
import { requireAuth } from '@/server/auth/http';
import { ensureDatabaseReady } from '@/server/database/migrate';
import { trafficRequests } from '@/server/database/schema';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const auth = requireAuth(req, { permission: 'traffic.metadata.view', checkCsrf: false });
  if (!auth.ok) return auth.response;

  const encoder = new TextEncoder();
  let lastSeenIso = new Date(Date.now() - 5000).toISOString();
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

      send('connected', { timestamp: new Date().toISOString() });

      const timer = setInterval(() => {
        if (closed) {
          clearInterval(timer);
          return;
        }
        try {
          const { db } = ensureDatabaseReady();
          const rows = db
            .select({
              id: trafficRequests.id,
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
            .where(gt(trafficRequests.createdAt, lastSeenIso))
            .orderBy(desc(trafficRequests.createdAt))
            .limit(25)
            .all();

          if (rows.length > 0) {
            lastSeenIso = rows[0]!.createdAt;
            send('requests', rows.reverse());
          } else {
            send('ping', { ts: Date.now() });
          }
        } catch {
          // ignore transient lock
        }
      }, 1500);

      req.signal.addEventListener('abort', () => {
        closed = true;
        clearInterval(timer);
        try {
          controller.close();
        } catch {
          // ignore
        }
      });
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
