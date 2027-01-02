import { and, asc, eq, gt, or } from 'drizzle-orm';
import { getSessionFromRequest, requireAuth } from '@/server/auth/http';
import { hasPermission } from '@/server/auth/service';
import { ensureDatabaseReady } from '@/server/database/migrate';
import { mailEvents } from '@/server/database/schema';
import { getMailStats } from '@/server/mail/storage';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const auth = requireAuth(req, { permission: 'traffic.metadata.view', checkCsrf: false });
  if (!auth.ok) return auth.response;

  const encoder = new TextEncoder();
  let lastCreatedAt = new Date(Date.now() - 2000).toISOString();
  let lastId = '';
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

      try {
        send('connected', { timestamp: new Date().toISOString(), stats: getMailStats() });
      } catch {
        send('connected', { timestamp: new Date().toISOString() });
      }

      const timer = setInterval(() => {
        if (closed) {
          clearInterval(timer);
          return;
        }

        const currentSession = getSessionFromRequest(req);
        if (!currentSession || !hasPermission(currentSession.user, 'traffic.metadata.view')) {
          send('unauthorized', { message: 'Session expired or permission revoked.' });
          closeStream(timer);
          return;
        }

        try {
          const { db } = ensureDatabaseReady();
          const cursorFilter = lastId
            ? or(
                gt(mailEvents.createdAt, lastCreatedAt),
                and(eq(mailEvents.createdAt, lastCreatedAt), gt(mailEvents.id, lastId)),
              )
            : gt(mailEvents.createdAt, lastCreatedAt);

          const rows = db
            .select()
            .from(mailEvents)
            .where(cursorFilter)
            .orderBy(asc(mailEvents.createdAt), asc(mailEvents.id))
            .limit(50)
            .all();

          if (rows.length > 0) {
            const newest = rows[rows.length - 1]!;
            lastCreatedAt = newest.createdAt;
            lastId = newest.id;
            send('events', { events: rows, stats: getMailStats() });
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
