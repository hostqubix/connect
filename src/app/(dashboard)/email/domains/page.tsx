'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '@/lib/api-client';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Label } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { MailAliasInfo, MailDomainInfo, MailMailboxInfo } from '@/server/mail/types';

export default function MailDomainsPage() {
  const qc = useQueryClient();
  const [domName, setDomName] = useState('');
  const [domPolicy, setDomPolicy] = useState<'capture_all' | 'catch_all' | 'strict'>('capture_all');
  const [aliasUser, setAliasUser] = useState('');
  const [aliasDomainId, setAliasDomainId] = useState('');
  const [aliasTargetId, setAliasTargetId] = useState('');

  const domQuery = useQuery({ queryKey: ['mail-domains'], queryFn: () => apiFetch<{ domains: MailDomainInfo[] }>('/api/mail/domains') });
  const mbQuery = useQuery({ queryKey: ['mail-mailboxes'], queryFn: () => apiFetch<{ mailboxes: MailMailboxInfo[] }>('/api/mail/mailboxes') });
  const aliQuery = useQuery({ queryKey: ['mail-aliases'], queryFn: () => apiFetch<{ aliases: MailAliasInfo[] }>('/api/mail/aliases') });

  const domains = domQuery.data?.domains ?? [];
  const mailboxes = mbQuery.data?.mailboxes ?? [];
  const aliases = aliQuery.data?.aliases ?? [];
  const effAliasDom = aliasDomainId || domains[0]?.id || '';
  const effTargetMb = aliasTargetId || mailboxes[0]?.id || '';

  const addDomain = useMutation({
    mutationFn: () => apiFetch('/api/mail/domains', { method: 'POST', body: JSON.stringify({ name: domName.trim().toLowerCase(), unknownRecipientPolicy: domPolicy }) }),
    onSuccess: () => { toast.success('Domain added'); setDomName(''); void qc.invalidateQueries({ queryKey: ['mail-domains'] }); },
    onError: (err) => toast.error((err as Error).message),
  });

  const addAlias = useMutation({
    mutationFn: () => apiFetch('/api/mail/aliases', { method: 'POST', body: JSON.stringify({ domainId: effAliasDom, username: aliasUser.trim().toLowerCase(), targetMailboxId: effTargetMb }) }),
    onSuccess: () => { toast.success('Alias created'); setAliasUser(''); void qc.invalidateQueries({ queryKey: ['mail-aliases'] }); },
    onError: (err) => toast.error((err as Error).message),
  });

  return (
    <div className="space-y-5">
      {/* Domains */}
      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Local Email Domains</CardTitle>
          <CardDescription>Control how unknown recipients are handled per domain (capture-all, catch-all, or strict 550 reject).</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-end gap-2">
            <div className="space-y-1 flex-1 min-w-[180px] max-w-xs">
              <Label>Domain Name</Label>
              <Input value={domName} onChange={(e) => setDomName(e.target.value)} placeholder="myproject.test" autoComplete="off" className="text-xs" />
            </div>
            <div className="space-y-1 w-56">
              <Label>Unknown Recipients</Label>
              <Select value={domPolicy} onValueChange={(v) => setDomPolicy(v as typeof domPolicy)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="capture_all">Capture-All (Unassigned)</SelectItem>
                  <SelectItem value="catch_all">Catch-All Mailbox</SelectItem>
                  <SelectItem value="strict">Strict (Reject 550)</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <Button size="sm" className="h-9" disabled={!domName.trim()} loading={addDomain.isPending} onClick={() => addDomain.mutate()}>
              <Plus className="h-3.5 w-3.5" /> Add Domain
            </Button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="border-b border-border text-muted-foreground">
                <tr>
                  <th className="py-2 pr-3 text-left font-medium">Domain</th>
                  <th className="py-2 pr-3 text-right font-medium">Mailboxes</th>
                  <th className="py-2 pr-3 text-right font-medium">Aliases</th>
                  <th className="py-2 pr-3 text-right font-medium">Messages</th>
                  <th className="py-2 pr-3 text-left font-medium">Policy</th>
                  <th className="py-2 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {domains.map((d) => (
                  <tr key={d.id}>
                    <td className="py-2.5 pr-3 font-mono font-medium">
                      {d.name} {d.isDefault && <Badge variant="outline" className="text-[9px] ml-1">default</Badge>}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono">{d.mailboxCount}</td>
                    <td className="py-2.5 pr-3 text-right font-mono">{d.aliasCount}</td>
                    <td className="py-2.5 pr-3 text-right font-mono">{d.messageCount}</td>
                    <td className="py-2.5 pr-3"><Badge variant="outline" className="text-[10px]">{d.unknownRecipientPolicy}</Badge></td>
                    <td className="py-2.5 text-right">
                      {!d.isDefault && (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 text-destructive hover:text-destructive"
                          onClick={() => void apiFetch(`/api/mail/domains/${encodeURIComponent(d.id)}`, { method: 'DELETE' }).then(() => { toast.success('Domain deleted'); void qc.invalidateQueries({ queryKey: ['mail-domains'] }); }).catch((e: Error) => toast.error(e.message))}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* Aliases */}
      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Email Aliases</CardTitle>
          <CardDescription>Route multiple addresses (e.g., help@hostqubix.test) into a single target mailbox.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-end gap-2">
            <div className="space-y-1">
              <Label>Alias Username</Label>
              <Input value={aliasUser} onChange={(e) => setAliasUser(e.target.value)} placeholder="help" autoComplete="off" className="text-xs w-36" />
            </div>
            <div className="space-y-1 w-44">
              <Label>Domain</Label>
              <Select value={effAliasDom} onValueChange={setAliasDomainId}>
                <SelectTrigger><SelectValue placeholder="Domain" /></SelectTrigger>
                <SelectContent>
                  {domains.map((d) => <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1 w-56">
              <Label>Target Mailbox</Label>
              <Select value={effTargetMb} onValueChange={setAliasTargetId}>
                <SelectTrigger><SelectValue placeholder="Mailbox" /></SelectTrigger>
                <SelectContent>
                  {mailboxes.map((m) => <SelectItem key={m.id} value={m.id}>{m.address}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <Button size="sm" className="h-9" disabled={!aliasUser.trim() || !effAliasDom || !effTargetMb} loading={addAlias.isPending} onClick={() => addAlias.mutate()}>
              <Plus className="h-3.5 w-3.5" /> Add Alias
            </Button>
          </div>

          {aliases.length === 0 ? (
            <p className="text-xs text-muted-foreground">No aliases configured yet.</p>
          ) : (
            <div className="divide-y divide-border rounded-md border border-border">
              {aliases.map((a) => (
                <div key={a.id} className="flex items-center justify-between gap-2 px-3 py-2 text-xs font-mono">
                  <span className="flex items-center gap-2 min-w-0 truncate">
                    <span>{a.address}</span>
                    <ArrowRight className="h-3 w-3 text-muted-foreground shrink-0" />
                    <span className="text-muted-foreground">{a.targetMailboxAddress}</span>
                  </span>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7 text-destructive hover:text-destructive shrink-0"
                    onClick={() => void apiFetch(`/api/mail/aliases/${encodeURIComponent(a.id)}`, { method: 'DELETE' }).then(() => { toast.success('Alias deleted'); void qc.invalidateQueries({ queryKey: ['mail-aliases'] }); })}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
