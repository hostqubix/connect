'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  ArrowLeft,
  Copy,
  FlaskConical,
  MailOpen,
  RefreshCw,
  Search,
  Star,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '@/lib/api-client';
import { cn } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { DeliveryTable, type DeliveryRow } from '@/components/mail/delivery-list';
import type { MailMailboxInfo } from '@/server/mail/types';

type Folder = 'inbox' | 'unread' | 'starred' | 'archived' | 'trash';

export default function MailboxInboxPage() {
  const params = useParams<{ mailboxId: string }>();
  const qc = useQueryClient();
  const mailboxId = decodeURIComponent(params.mailboxId || '');

  const [folder, setFolder] = useState<Folder>('inbox');
  const [search, setSearch] = useState('');
  const [checkedIds, setCheckedIds] = useState<Set<string>>(new Set());

  const sp = new URLSearchParams({ folder });
  if (search.trim()) sp.set('search', search.trim());

  const query = useQuery({
    queryKey: ['mail-mailbox-inbox', mailboxId, folder, search],
    enabled: Boolean(mailboxId),
    queryFn: () =>
      apiFetch<{
        mailbox: MailMailboxInfo;
        deliveries: DeliveryRow[];
        total: number;
        folderCounts: Record<Folder, number>;
      }>(`/api/mail/mailboxes/${encodeURIComponent(mailboxId)}/messages?${sp.toString()}`),
  });

  useEffect(() => {
    const es = new EventSource('/api/mail/events/stream');
    es.addEventListener('events', () => {
      void qc.invalidateQueries({ queryKey: ['mail-mailbox-inbox', mailboxId] });
    });
    return () => es.close();
  }, [qc, mailboxId]);

  const mb = query.data?.mailbox;
  const rows = query.data?.deliveries ?? [];
  const counts = query.data?.folderCounts;
  const refresh = () => void qc.invalidateQueries({ queryKey: ['mail-mailbox-inbox', mailboxId] });

  const runBulk = async (action: 'mark_read' | 'star' | 'archive' | 'trash' | 'restore' | 'delete') => {
    const ids = Array.from(checkedIds);
    if (ids.length === 0) return;
    await apiFetch('/api/mail/deliveries/bulk', { method: 'POST', body: JSON.stringify({ action, ids }) });
    setCheckedIds(new Set());
    toast.success(`Updated ${ids.length} message(s)`);
    refresh();
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" className="h-7 px-2" asChild>
              <Link href="/email/mailboxes"><ArrowLeft className="h-3.5 w-3.5" /> Mailboxes</Link>
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-semibold tracking-tight">{mb?.displayName ?? 'Mailbox'}</h1>
            {mb && <Badge variant={mb.status === 'active' ? 'outline' : 'secondary'} className="text-[10px]">{mb.status}</Badge>}
          </div>
          {mb && (
            <button type="button" onClick={() => { void navigator.clipboard.writeText(mb.address); toast.success(`Copied ${mb.address}`); }} className="inline-flex items-center gap-1.5 text-xs font-mono text-muted-foreground hover:text-foreground">
              {mb.address} <Copy className="h-3 w-3" />
            </button>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={refresh}><RefreshCw className="h-3.5 w-3.5" /> Refresh</Button>
          {mb && (
            <Button size="sm" asChild>
              <Link href={`/email/testing?to=${encodeURIComponent(mb.address)}`}><FlaskConical className="h-3.5 w-3.5" /> Send Test Email</Link>
            </Button>
          )}
        </div>
      </div>

      {/* Compact folder tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-2">
        <div className="flex flex-wrap gap-1">
          {([
            ['inbox', 'Inbox'],
            ['unread', 'Unread'],
            ['starred', 'Starred'],
            ['archived', 'Archived'],
            ['trash', 'Trash'],
          ] as Array<[Folder, string]>).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => { setFolder(id); setCheckedIds(new Set()); }}
              className={cn(
                'px-3 py-1.5 rounded-md text-xs font-medium inline-flex items-center gap-1.5 transition-colors',
                folder === id ? 'bg-accent text-foreground' : 'text-muted-foreground hover:text-foreground hover:bg-accent/50',
              )}
            >
              {label}
              {counts && <span className="text-[10px] font-mono opacity-75">{counts[id] ?? 0}</span>}
            </button>
          ))}
        </div>
        <div className="relative w-full sm:w-64">
          <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search this mailbox…" className="h-8 pl-8 text-xs" />
        </div>
      </div>

      {checkedIds.size > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-muted/30 px-3 py-2 text-xs">
          <span className="font-medium">{checkedIds.size} selected</span>
          <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => void runBulk('mark_read')}><MailOpen className="h-3 w-3" /> Read</Button>
          <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => void runBulk('star')}><Star className="h-3 w-3" /> Star</Button>
          <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => void runBulk('archive')}><Archive className="h-3 w-3" /> Archive</Button>
          {folder === 'trash' ? (
            <>
              <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => void runBulk('restore')}>Restore</Button>
              <Button size="sm" variant="destructive" className="h-7 text-xs" onClick={() => void runBulk('delete')}><Trash2 className="h-3 w-3" /> Delete Forever</Button>
            </>
          ) : (
            <Button size="sm" variant="destructive" className="h-7 text-xs" onClick={() => void runBulk('trash')}><Trash2 className="h-3 w-3" /> Trash</Button>
          )}
        </div>
      )}

      {rows.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border p-10 text-center text-xs text-muted-foreground">
          No messages in {folder}. Send an email to <span className="font-mono">{mb?.address ?? 'this mailbox'}</span> via SMTP <span className="font-mono">127.0.0.1:1025</span>.
        </div>
      ) : (
        <DeliveryTable
          rows={rows}
          showMailbox={false}
          checkedIds={checkedIds}
          onToggleCheck={(id) => setCheckedIds((prev) => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; })}
          onToggleAll={() => setCheckedIds(rows.every((r) => checkedIds.has(r.deliveryId)) ? new Set() : new Set(rows.map((r) => r.deliveryId)))}
          onToggleStar={(r) => void apiFetch(`/api/mail/deliveries/${encodeURIComponent(r.deliveryId)}`, { method: 'PATCH', body: JSON.stringify({ isStarred: !r.isStarred }) }).then(refresh)}
          onArchive={(r) => void apiFetch(`/api/mail/deliveries/${encodeURIComponent(r.deliveryId)}`, { method: 'PATCH', body: JSON.stringify({ isArchived: !r.isArchived }) }).then(refresh)}
          onTrashOrRestore={(r) => void (r.isTrashed
            ? apiFetch(`/api/mail/deliveries/${encodeURIComponent(r.deliveryId)}/restore`, { method: 'POST' })
            : apiFetch(`/api/mail/deliveries/${encodeURIComponent(r.deliveryId)}`, { method: 'DELETE' })).then(refresh)}
        />
      )}
    </div>
  );
}
