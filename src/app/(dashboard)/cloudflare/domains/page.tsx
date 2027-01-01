'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Globe, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '@/lib/api-client';
import { EmptyState, PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Label } from '@/components/ui/input';
import { StatusBadge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

interface Zone {
  id: string;
  name: string;
  status: string;
  planName: string | null;
}

interface DnsRec {
  id: string;
  zoneId: string;
  type: string;
  name: string;
  content: string;
  ttl: number;
  proxied: boolean;
  managedByHostqubix: boolean;
}

export default function DomainsDnsPage() {
  const qc = useQueryClient();
  const [selectedZoneId, setSelectedZoneId] = useState<string>('');
  const [search, setSearch] = useState('');
  const [newRec, setNewRec] = useState({ type: 'CNAME', name: '', content: '', proxied: true });

  const { data, isLoading } = useQuery({
    queryKey: ['cf-resources'],
    queryFn: () => apiFetch<{ zones: Zone[]; dnsRecords: DnsRec[] }>('/api/cloudflare/resources'),
  });

  const activeZoneId = selectedZoneId || data?.zones[0]?.id || '';
  const filteredRecords = (data?.dnsRecords || []).filter(
    (r) =>
      (!activeZoneId || r.zoneId === activeZoneId) &&
      (!search || r.name.includes(search) || r.content.includes(search)),
  );

  const createDns = useMutation({
    mutationFn: () =>
      apiFetch('/api/cloudflare/dns', {
        method: 'POST',
        body: JSON.stringify({ zoneId: activeZoneId, ...newRec }),
      }),
    onSuccess: () => {
      toast.success('DNS record created.');
      setNewRec({ type: 'CNAME', name: '', content: '', proxied: true });
      void qc.invalidateQueries({ queryKey: ['cf-resources'] });
    },
    onError: (err) => toast.error((err as Error).message),
  });

  const deleteDns = useMutation({
    mutationFn: (recordId: string) =>
      apiFetch('/api/cloudflare/dns', { method: 'DELETE', body: JSON.stringify({ recordId }) }),
    onSuccess: () => {
      toast.success('DNS record deleted.');
      void qc.invalidateQueries({ queryKey: ['cf-resources'] });
    },
    onError: (err) => toast.error((err as Error).message),
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Domains & DNS Records"
        description="Zones are automatically discovered from your connected Cloudflare accounts. No manual zone registration required."
      />

      {isLoading ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <CardHeader className="flex flex-row items-center justify-between gap-3">
              <div className="space-y-2">
                <Skeleton className="h-5 w-40" />
                <Skeleton className="h-3.5 w-56" />
              </div>
              <Skeleton className="h-9 w-56" />
            </CardHeader>
            <CardContent className="space-y-3">
              <Skeleton className="h-9 w-full" />
              <div className="space-y-2">
                {[0, 1, 2, 3, 4].map((i) => (
                  <Skeleton key={i} className="h-9 w-full" />
                ))}
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="space-y-2">
              <Skeleton className="h-5 w-36" />
              <Skeleton className="h-3.5 w-48" />
            </CardHeader>
            <CardContent className="space-y-3">
              <Skeleton className="h-9 w-full" />
              <Skeleton className="h-9 w-full" />
              <Skeleton className="h-9 w-full" />
              <Skeleton className="h-9 w-full" />
            </CardContent>
          </Card>
        </div>
      ) : !data?.zones || data.zones.length === 0 ? (
        <EmptyState
          icon={<Globe className="h-5 w-5" />}
          title="No zones discovered yet"
          description="Connect a Cloudflare account under Cloudflare → Accounts & Auth to automatically discover domains and DNS records."
        />
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <Card className="lg:col-span-2">
              <CardHeader className="flex flex-row items-center justify-between gap-3">
                <div>
                  <CardTitle>Discovered Zones</CardTitle>
                  <CardDescription>{data.zones.length} domains synchronized from Cloudflare</CardDescription>
                </div>
                <div className="w-56">
                  <Select value={activeZoneId} onValueChange={setSelectedZoneId}>
                    <SelectTrigger>
                      <SelectValue placeholder="Select domain" />
                    </SelectTrigger>
                    <SelectContent>
                      {data.zones.map((z) => (
                        <SelectItem key={z.id} value={z.id}>
                          {z.name} ({z.status})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </CardHeader>
              <CardContent className="space-y-3">
                <Input
                  placeholder="Filter DNS records…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
                <div className="overflow-x-auto border border-border rounded-md">
                  <table className="w-full text-xs">
                    <thead className="border-b border-border bg-muted/40 text-left text-muted-foreground">
                      <tr>
                        <th className="px-3 py-2 font-medium">Type</th>
                        <th className="px-3 py-2 font-medium">Name</th>
                        <th className="px-3 py-2 font-medium">Content</th>
                        <th className="px-3 py-2 font-medium">Proxied</th>
                        <th className="px-3 py-2 font-medium w-12"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border font-mono">
                      {filteredRecords.map((r) => (
                        <tr key={r.id}>
                          <td className="px-3 py-2 font-semibold">{r.type}</td>
                          <td className="px-3 py-2">{r.name}</td>
                          <td className="px-3 py-2 truncate max-w-[240px] text-muted-foreground">{r.content}</td>
                          <td className="px-3 py-2 font-sans">
                            <StatusBadge status={r.proxied ? 'active' : 'inactive'} />
                          </td>
                          <td className="px-3 py-2">
                            <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => deleteDns.mutate(r.id)}>
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Create DNS Record</CardTitle>
                <CardDescription>Added directly to the selected discovered zone.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="space-y-1">
                  <Label>Type</Label>
                  <Select value={newRec.type} onValueChange={(v) => setNewRec({ ...newRec, type: v })}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {['A', 'AAAA', 'CNAME', 'TXT', 'MX'].map((t) => (
                        <SelectItem key={t} value={t}>{t}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label>Name</Label>
                  <Input
                    placeholder="api.example.com"
                    value={newRec.name}
                    onChange={(e) => setNewRec({ ...newRec, name: e.target.value })}
                  />
                </div>
                <div className="space-y-1">
                  <Label>Content</Label>
                  <Input
                    placeholder="target"
                    value={newRec.content}
                    onChange={(e) => setNewRec({ ...newRec, content: e.target.value })}
                  />
                </div>
                <label className="flex items-center gap-2 text-xs">
                  <input
                    type="checkbox"
                    checked={newRec.proxied}
                    onChange={(e) => setNewRec({ ...newRec, proxied: e.target.checked })}
                  />
                  Proxied through Cloudflare
                </label>
                <Button
                  className="w-full"
                  loading={createDns.isPending}
                  loadingText="Adding record…"
                  onClick={() => createDns.mutate()}
                  disabled={!newRec.name || !newRec.content}
                >
                  <Plus className="h-4 w-4" /> Add Record
                </Button>
              </CardContent>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
