'use client';

import React, { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, MailOpen, RefreshCw, Search, Star, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '@/lib/api-client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { DeliveryTable, type DeliveryRow } from '@/components/mail/delivery-list';
import type { MailDomainInfo, MailMailboxInfo } from '@/server/mail/types';

export default function AllMessagesPage() {
  const qc = useQueryClient();
  const [folder, setFolder] = useState<'all' | 'inbox' | 'unread' | 'starred' | 'archived' | 'trash'>('all');
  const [mailboxId, setMailboxId] = useState('all');
  const [domainId, setDomainId] = useState('all');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<'desc' | 'asc'>('desc');
  const [checkedIds, setCheckedIds] = useState<Set<string>>(new Set());

  const mbQuery = useQuery({
    queryKey: ['mail-mailboxes'],
    queryFn: () => apiFetch<{ mailboxes: MailMailboxInfo[] }>('/api/mail/mailboxes'),
  });
  const domQuery = useQuery({
    queryKey: ['mail-domains'],
    queryFn: () => apiFetch<{ domains: MailDomainInfo[] }>('/api/mail/domains'),
  });

  const sp = new URLSearchParams();
  sp.set('folder', folder);
  if (mailboxId !== 'all') sp.set('mailboxId', mailboxId);
  if (domainId !== 'all') sp.set('domainId', domainId);
  if (search.trim()) sp.set('search', search.trim());
  sp.set('sort', sort);

  const listQuery = useQuery({
    queryKey: ['mail-deliveries', 'all', folder, mailboxId, domainId, search, sort],
    queryFn: () =>
      apiFetch<{ deliveries: DeliveryRow[]; total: number; folderCounts: Record<string, number> }>(
        `/api/mail/deliveries?${sp.toString()}`,
      ),
  });

  useEffect(() => {
    const es = new EventSource('/api/mail/events/stream');
    es.addEventListener('events', () => {
      void qc.invalidateQueries({ queryKey: ['mail-deliveries'] });
    });
    return () => es.close();
  }, [qc]);

  const rows = listQuery.data?.deliveries ?? [];
  const refresh = () => void qc.invalidateQueries({ queryKey: ['mail-deliveries'] });

  const runBulk = async (action: 'mark_read' | 'mark_unread' | 'star' | 'archive' | 'trash' | 'delete' | 'restore') => {
    const ids = Array.from(checkedIds);
    if (ids.length === 0) return;
    await apiFetch('/api/mail/deliveries/bulk', { method: 'POST', body: JSON.stringify({ action, ids }) });
    setCheckedIds(new Set());
    toast.success(`Updated ${ids.length} message(s)`);
    refresh();
  };

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px] max-w-md">
          <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search subject, sender, recipient…" className="h-9 pl-8 text-xs" />
        </div>
        <div className="w-48">
          <Select value={mailboxId} onValueChange={setMailboxId}>
            <SelectTrigger><SelectValue placeholder="All Mailboxes" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Mailboxes</SelectItem>
              {(mbQuery.data?.mailboxes ?? []).map((m) => (
                <SelectItem key={m.id} value={m.id}>{m.address}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="w-40">
          <Select value={domainId} onValueChange={setDomainId}>
            <SelectTrigger><SelectValue placeholder="All Domains" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Domains</SelectItem>
              {(domQuery.data?.domains ?? []).map((d) => (
                <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="w-32">
          <Select value={folder} onValueChange={(v) => setFolder(v as typeof folder)}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Active</SelectItem>
              <SelectItem value="inbox">Inbox</SelectItem>
              <SelectItem value="unread">Unread</SelectItem>
              <SelectItem value="starred">Starred</SelectItem>
              <SelectItem value="archived">Archived</SelectItem>
              <SelectItem value="trash">Trash</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <Button variant="outline" size="sm" className="h-9" onClick={() => setSort((s) => (s === 'desc' ? 'asc' : 'desc'))}>
          {sort === 'desc' ? 'Newest' : 'Oldest'}
        </Button>
        <Button variant="outline" size="sm" className="h-9 ml-auto" onClick={refresh}>
          <RefreshCw className="h-3.5 w-3.5" /> Refresh
        </Button>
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
          No messages match the current filters.
        </div>
      ) : (
        <DeliveryTable
          rows={rows}
          showMailbox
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
