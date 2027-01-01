'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { HeartPulse, Pause, Play, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '@/lib/api-client';
import { formatPercent, formatRelativeTime } from '@/lib/utils';
import { EmptyState, PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Label } from '@/components/ui/input';
import { StatusBadge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

interface MonitorItem {
  id: string;
  name: string;
  monitorType: string;
  targetUrl: string | null;
  targetHost: string | null;
  targetPort: number | null;
  intervalSeconds: number;
  enabled: boolean;
  currentStatus: string;
  lastCheckedAt: string | null;
  stats24h: {
    totalChecks: number;
    observedUptimePercent: number | null;
    avgDurationMs: number | null;
  };
}

interface IncidentItem {
  id: string;
  monitorId: string;
  status: string;
  failureReason: string | null;
  startedAt: string;
  resolvedAt: string | null;
}

export default function MonitoringPage() {
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const [monitorType, setMonitorType] = useState<'http' | 'https' | 'tcp' | 'dns' | 'tls'>('http');
  const [target, setTarget] = useState('http://127.0.0.1:3080/api/health');

  const { data, isLoading } = useQuery({
    queryKey: ['monitoring'],
    queryFn: () =>
      apiFetch<{ monitors: MonitorItem[]; incidents: IncidentItem[] }>('/api/monitoring'),
    refetchInterval: 10_000,
  });

  const createMutation = useMutation({
    mutationFn: () =>
      apiFetch('/api/monitoring', {
        method: 'POST',
        body: JSON.stringify({
          action: 'create',
          name,
          monitorType,
          ...(monitorType === 'http' || monitorType === 'https'
            ? { targetUrl: target }
            : { targetHost: target.split(':')[0], targetPort: Number(target.split(':')[1]) || 443 }),
          intervalSeconds: 60,
        }),
      }),
    onSuccess: () => {
      toast.success('Health monitor created.');
      setName('');
      void qc.invalidateQueries({ queryKey: ['monitoring'] });
    },
    onError: (err) => toast.error((err as Error).message),
  });

  const runNow = useMutation({
    mutationFn: (monitorId: string) =>
      apiFetch('/api/monitoring', {
        method: 'POST',
        body: JSON.stringify({ action: 'run_now', monitorId }),
      }),
    onSuccess: () => {
      toast.success('Health check executed.');
      void qc.invalidateQueries({ queryKey: ['monitoring'] });
    },
    onError: (err) => toast.error((err as Error).message),
  });

  const toggle = useMutation({
    mutationFn: (payload: { monitorId: string; enabled: boolean }) =>
      apiFetch('/api/monitoring', { method: 'POST', body: JSON.stringify({ action: 'toggle', ...payload }) }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['monitoring'] }),
  });

  const remove = useMutation({
    mutationFn: (monitorId: string) =>
      apiFetch('/api/monitoring', { method: 'DELETE', body: JSON.stringify({ monitorId }) }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['monitoring'] }),
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Health Monitoring"
        description="Persistent HTTP, HTTPS, TCP, DNS, and TLS checks executed independently of your browser."
      />

      <Card>
        <CardHeader><CardTitle>Create Monitor</CardTitle></CardHeader>
        <CardContent className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
          <div className="space-y-1">
            <Label>Name</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Local App Health" />
          </div>
          <div className="space-y-1">
            <Label>Type</Label>
            <Select value={monitorType} onValueChange={(v) => setMonitorType(v as 'http' | 'https' | 'tcp' | 'dns' | 'tls')}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="http">HTTP</SelectItem>
                <SelectItem value="https">HTTPS</SelectItem>
                <SelectItem value="tcp">TCP</SelectItem>
                <SelectItem value="dns">DNS</SelectItem>
                <SelectItem value="tls">TLS Cert</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label>Target URL / Host</Label>
            <Input value={target} onChange={(e) => setTarget(e.target.value)} className="font-mono text-xs" />
          </div>
          <Button loading={createMutation.isPending} loadingText="Adding…" onClick={() => createMutation.mutate()} disabled={!name || !target}>
            <Plus className="h-4 w-4" /> Add Monitor
          </Button>
        </CardContent>
      </Card>

      {isLoading ? (
        <div className="grid grid-cols-1 gap-3">
          {[0, 1, 2].map((i) => (
            <Card key={i}>
              <CardContent className="flex items-center justify-between gap-4 p-4">
                <div className="space-y-2">
                  <Skeleton className="h-4 w-44" />
                  <Skeleton className="h-3.5 w-64" />
                </div>
                <Skeleton className="h-8 w-24" />
              </CardContent>
            </Card>
          ))}
        </div>
      ) : data?.monitors && data.monitors.length > 0 ? (
        <div className="grid grid-cols-1 gap-3">
          {data.monitors.map((m) => (
            <Card key={m.id}>
              <CardContent className="flex flex-wrap items-center justify-between gap-4 p-4 text-xs">
                <div>
                  <p className="font-medium flex items-center gap-2">
                    {m.name}
                    <StatusBadge status={m.currentStatus} />
                    <span className="font-mono text-[10px] uppercase text-muted-foreground">{m.monitorType}</span>
                  </p>
                  <p className="font-mono text-[11px] text-muted-foreground mt-0.5">
                    {m.targetUrl || `${m.targetHost}:${m.targetPort || ''}`} · every {m.intervalSeconds}s · last {formatRelativeTime(m.lastCheckedAt)}
                  </p>
                </div>
                <div className="flex items-center gap-4">
                  <div className="text-right font-mono">
                    <div>Uptime (24h): {formatPercent(m.stats24h.observedUptimePercent)}</div>
                    <div className="text-[11px] text-muted-foreground">
                      Avg: {m.stats24h.avgDurationMs !== null ? `${m.stats24h.avgDurationMs} ms` : '—'} ({m.stats24h.totalChecks} checks)
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <Button size="sm" variant="outline" onClick={() => runNow.mutate(m.id)}>Run Now</Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="h-8 w-8"
                      onClick={() => toggle.mutate({ monitorId: m.id, enabled: !m.enabled })}
                    >
                      {m.enabled ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                    </Button>
                    <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => remove.mutate(m.id)}>
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      ) : (
        <EmptyState
          icon={<HeartPulse className="h-5 w-5" />}
          title="No health monitors configured"
          description="Add an HTTP, TCP, DNS, or TLS monitor above to track availability and incidents."
        />
      )}

      {data?.incidents && data.incidents.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Incident History</CardTitle>
            <CardDescription>Automatically opened and resolved based on configured thresholds.</CardDescription>
          </CardHeader>
          <CardContent className="divide-y divide-border text-xs">
            {data.incidents.map((inc) => (
              <div key={inc.id} className="flex items-center justify-between py-2.5">
                <div>
                  <p className="flex items-center gap-2">
                    <StatusBadge status={inc.status} />
                    <span>{inc.failureReason || 'Health check failure'}</span>
                  </p>
                  <p className="text-[11px] text-muted-foreground mt-0.5">
                    Started {formatRelativeTime(inc.startedAt)}
                    {inc.resolvedAt ? ` · Resolved ${formatRelativeTime(inc.resolvedAt)}` : ''}
                  </p>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
