'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Inbox, Plus, Search, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '@/lib/api-client';
import { formatRelativeTime } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input, Label } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { formatBytes } from '@/components/mail/types';
import type { MailDomainInfo, MailMailboxInfo } from '@/server/mail/types';

export default function MailboxesPage() {
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [username, setUsername] = useState('');
  const [domainId, setDomainId] = useState('');
  const [description, setDescription] = useState('');
  const [retentionDays, setRetentionDays] = useState(30);
  const [maxMessages, setMaxMessages] = useState(500);
  const [storageQuotaMb, setStorageQuotaMb] = useState(256);

  const mbQuery = useQuery({
    queryKey: ['mail-mailboxes', search],
    queryFn: () =>
      apiFetch<{ mailboxes: MailMailboxInfo[] }>(
        `/api/mail/mailboxes${search.trim() ? `?search=${encodeURIComponent(search.trim())}` : ''}`,
      ),
  });

  const domQuery = useQuery({
    queryKey: ['mail-domains'],
    queryFn: () => apiFetch<{ domains: MailDomainInfo[] }>('/api/mail/domains'),
  });

  const domains = domQuery.data?.domains ?? [];
  const effectiveDomainId = domainId || domains.find((d) => d.isDefault)?.id || domains[0]?.id || '';
  const selectedDomain = domains.find((d) => d.id === effectiveDomainId);
  const previewAddress = `${(username || 'username').trim().toLowerCase()}@${selectedDomain?.name ?? 'hostqubix.test'}`;

  const createMutation = useMutation({
    mutationFn: () =>
      apiFetch<MailMailboxInfo>('/api/mail/mailboxes', {
        method: 'POST',
        body: JSON.stringify({
          displayName: displayName.trim(),
          username: username.trim().toLowerCase(),
          domainId: effectiveDomainId,
          description: description.trim() || null,
          retentionDays,
          maxMessages,
          storageQuotaMb,
        }),
      }),
    onSuccess: (mb) => {
      toast.success(`Created mailbox ${mb.address}`);
      setCreateOpen(false);
      setDisplayName('');
      setUsername('');
      setDescription('');
      void qc.invalidateQueries({ queryKey: ['mail-mailboxes'] });
      void qc.invalidateQueries({ queryKey: ['mail-overview'] });
    },
    onError: (err) => toast.error((err as Error).message),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => apiFetch(`/api/mail/mailboxes/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    onSuccess: () => {
      toast.success('Mailbox deleted');
      void qc.invalidateQueries({ queryKey: ['mail-mailboxes'] });
      void qc.invalidateQueries({ queryKey: ['mail-overview'] });
    },
    onError: (err) => toast.error((err as Error).message),
  });

  const toggleStatus = async (mb: MailMailboxInfo) => {
    await apiFetch(`/api/mail/mailboxes/${encodeURIComponent(mb.id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: mb.status === 'active' ? 'disabled' : 'active' }),
    });
    void qc.invalidateQueries({ queryKey: ['mail-mailboxes'] });
  };

  const mailboxes = mbQuery.data?.mailboxes ?? [];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="relative flex-1 min-w-[200px] max-w-sm">
          <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search mailboxes…" className="h-9 pl-8 text-xs" />
        </div>
        <Button size="sm" onClick={() => setCreateOpen(true)}>
          <Plus className="h-3.5 w-3.5" /> Create Mailbox
        </Button>
      </div>

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Card><CardContent className="p-4"><p className="text-[11px] text-muted-foreground">Total Mailboxes</p><p className="text-xl font-bold mt-0.5">{mailboxes.length}</p></CardContent></Card>
        <Card><CardContent className="p-4"><p className="text-[11px] text-muted-foreground">Active</p><p className="text-xl font-bold mt-0.5">{mailboxes.filter((m) => m.status === 'active').length}</p></CardContent></Card>
        <Card><CardContent className="p-4"><p className="text-[11px] text-muted-foreground">Unread Deliveries</p><p className="text-xl font-bold mt-0.5">{mailboxes.reduce((s, m) => s + m.unreadCount, 0)}</p></CardContent></Card>
        <Card><CardContent className="p-4"><p className="text-[11px] text-muted-foreground">Domains</p><p className="text-xl font-bold mt-0.5">{domains.length}</p></CardContent></Card>
      </div>

      <div className="overflow-x-auto rounded-lg border border-border bg-card">
        <table className="w-full text-xs">
          <thead className="border-b border-border bg-muted/40 text-muted-foreground">
            <tr>
              <th className="px-4 py-2.5 text-left font-medium">Mailbox</th>
              <th className="px-4 py-2.5 text-left font-medium">Email Address</th>
              <th className="px-4 py-2.5 text-right font-medium">Messages</th>
              <th className="px-4 py-2.5 text-right font-medium">Unread</th>
              <th className="px-4 py-2.5 text-right font-medium hidden sm:table-cell">Storage</th>
              <th className="px-4 py-2.5 text-right font-medium hidden md:table-cell">Last Received</th>
              <th className="px-4 py-2.5 text-left font-medium">Status</th>
              <th className="px-4 py-2.5 text-right font-medium">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {mailboxes.map((mb) => (
              <tr key={mb.id} className="hover:bg-accent/30">
                <td className="px-4 py-3 font-medium">
                  <Link href={`/email/mailboxes/${encodeURIComponent(mb.id)}`} className="hover:underline inline-flex items-center gap-1.5">
                    {mb.displayName}
                    {mb.isSystem && <Badge variant="outline" className="text-[9px] px-1 py-0">system</Badge>}
                  </Link>
                </td>
                <td className="px-4 py-3 font-mono text-[11px]">
                  <button type="button" className="inline-flex items-center gap-1 hover:text-primary" onClick={() => { void navigator.clipboard.writeText(mb.address); toast.success(`Copied ${mb.address}`); }}>
                    {mb.address} <Copy className="h-3 w-3 opacity-60" />
                  </button>
                </td>
                <td className="px-4 py-3 text-right font-mono">{mb.totalMessages}</td>
                <td className="px-4 py-3 text-right font-mono">{mb.unreadCount > 0 ? <Badge className="text-[10px] py-0">{mb.unreadCount}</Badge> : '0'}</td>
                <td className="px-4 py-3 text-right font-mono text-[11px] text-muted-foreground hidden sm:table-cell">{formatBytes(mb.storageBytes)}</td>
                <td className="px-4 py-3 text-right text-[11px] text-muted-foreground hidden md:table-cell">{mb.lastReceivedAt ? formatRelativeTime(mb.lastReceivedAt) : '—'}</td>
                <td className="px-4 py-3">
                  <button type="button" onClick={() => void toggleStatus(mb)}>
                    <Badge variant={mb.status === 'active' ? 'outline' : 'secondary'} className="text-[10px] cursor-pointer">{mb.status}</Badge>
                  </button>
                </td>
                <td className="px-4 py-3 text-right whitespace-nowrap">
                  <div className="inline-flex items-center gap-1">
                    <Button variant="outline" size="sm" className="h-7 text-xs" asChild>
                      <Link href={`/email/mailboxes/${encodeURIComponent(mb.id)}`}><Inbox className="h-3 w-3" /> Open</Link>
                    </Button>
                    {!mb.isSystem && (
                      <Button variant="ghost" size="icon" className="h-7 w-7 text-destructive hover:text-destructive" onClick={() => deleteMutation.mutate(mb.id)} title="Delete mailbox">
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create Local Mailbox</DialogTitle>
            <DialogDescription>Immediately starts receiving emails routed via Connect SMTP (no restart required).</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-xs">
            <div className="space-y-1">
              <Label>Display Name</Label>
              <Input value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="Support Team" autoComplete="off" />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label>Username</Label>
                <Input value={username} onChange={(e) => setUsername(e.target.value)} placeholder="support" autoComplete="off" />
              </div>
              <div className="space-y-1">
                <Label>Domain</Label>
                <Select value={effectiveDomainId} onValueChange={setDomainId}>
                  <SelectTrigger><SelectValue placeholder="Select domain" /></SelectTrigger>
                  <SelectContent>
                    {domains.map((d) => <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="rounded-md border border-border bg-muted/30 px-3 py-2 font-mono text-[11px]">
              Email Address: <strong>{previewAddress}</strong>
            </div>
            <div className="space-y-1">
              <Label>Description (optional)</Label>
              <Input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Customer support testing inbox" autoComplete="off" />
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1"><Label>Retention (d)</Label><Input type="number" min={1} value={retentionDays} onChange={(e) => setRetentionDays(Number(e.target.value) || 30)} /></div>
              <div className="space-y-1"><Label>Max Messages</Label><Input type="number" min={10} value={maxMessages} onChange={(e) => setMaxMessages(Number(e.target.value) || 500)} /></div>
              <div className="space-y-1"><Label>Quota (MiB)</Label><Input type="number" min={1} value={storageQuotaMb} onChange={(e) => setStorageQuotaMb(Number(e.target.value) || 256)} /></div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button loading={createMutation.isPending} disabled={!displayName.trim() || !username.trim() || !effectiveDomainId} onClick={() => createMutation.mutate()}>
              Create Mailbox
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
