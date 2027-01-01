'use client';

import React, { useEffect, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Activity, RefreshCw, RotateCw } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '@/lib/api-client';
import { formatBytes, formatDuration } from '@/lib/utils';
import { PageHeader, StatCard } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { StatusBadge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

interface TunnelOption {
  id: string;
  name: string;
  status: string;
}

interface TrafficRow {
  id: string;
  tunnelId?: string | null;
  tunnelName?: string | null;
  method: string;
  hostname: string;
  path: string;
  responseStatus: number | null;
  totalDurationMs: number | null;
  requestSizeBytes: number;
  responseSizeBytes: number;
  status: string;
  createdAt: string;
}

interface TrafficDetail {
  request: {
    id: string;
    method: string;
    path?: string;
    originUrl?: string | null;
    sanitizedUrl?: string;
    cloudflareRayId?: string | null;
    totalDurationMs?: number | null;
    sanitizedRequestHeaders?: string | null;
    sanitizedResponseHeaders?: string | null;
  };
  payloadMeta: Array<{
    id: string;
    payloadType: string;
    originalSizeBytes: number;
    capturedSizeBytes: number;
    isTruncated: boolean;
    isRedacted: boolean;
    captureStatus: string;
  }>;
  requestBody: string | null;
  responseBody: string | null;
}

export default function TrafficInspectorPage() {
  const [search, setSearch] = useState('');
  const [tunnelFilter, setTunnelFilter] = useState('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [liveRows, setLiveRows] = useState<TrafficRow[]>([]);

  const { data, isLoading, isFetching, refetch } = useQuery({
    queryKey: ['traffic-list', search, tunnelFilter],
    queryFn: () => {
      const params = new URLSearchParams();
      if (search) params.set('q', search);
      if (tunnelFilter !== 'all') params.set('tunnelId', tunnelFilter);
      return apiFetch<{
        requests: TrafficRow[];
        tunnels: TunnelOption[];
        analytics: {
          total: number;
          success: number;
          clientErrors: number;
          serverErrors: number;
          bytesIn: number;
          bytesOut: number;
          avgDurationMs: number | null;
        };
      }>(`/api/traffic?${params.toString()}`);
    },
    refetchInterval: 5000,
  });

  const { data: detail, isLoading: detailLoading } = useQuery({
    queryKey: ['traffic-detail', selectedId],
    queryFn: () => apiFetch<TrafficDetail>(`/api/traffic?id=${selectedId}&includePayloads=true`),
    enabled: Boolean(selectedId),
  });

  const handleTunnelFilterChange = (value: string) => {
    setTunnelFilter(value);
    setLiveRows([]);
  };

  useEffect(() => {
    const qs = tunnelFilter !== 'all' ? `?tunnelId=${encodeURIComponent(tunnelFilter)}` : '';
    const es = new EventSource(`/api/traffic/stream${qs}`);
    es.addEventListener('requests', (ev) => {
      try {
        const items = JSON.parse((ev as MessageEvent).data) as TrafficRow[];
        setLiveRows((prev) => [...items.reverse(), ...prev].slice(0, 50));
      } catch {
        // ignore
      }
    });
    return () => es.close();
  }, [tunnelFilter]);

  const replayMutation = useMutation({
    mutationFn: () => {
      const r = detail?.request;
      if (!r) throw new Error('No request selected');
      return apiFetch('/api/traffic', {
        method: 'POST',
        body: JSON.stringify({
          sourceTrafficRequestId: r.id,
          targetOriginUrl: r.originUrl || 'http://127.0.0.1:3000',
          method: r.method,
          path: r.path || '/',
          headers: {},
          confirmStateChanging: true,
        }),
      });
    },
    onSuccess: () => toast.success('Request replayed to local origin.'),
    onError: (err) => toast.error((err as Error).message),
  });

  const rows = liveRows.length > 0 && !search
    ? [...liveRows, ...(data?.requests || []).filter((r) => !liveRows.some((l) => l.id === r.id))].slice(0, 50)
    : data?.requests || [];

  const a = data?.analytics;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Traffic Inspector"
        description="Gateway-observed HTTP requests with redacted headers, encrypted opt-in payloads, and SSE live streaming."
        actions={
          <Button size="sm" variant="outline" loading={isFetching && !isLoading} loadingText="Refreshing…" onClick={() => refetch()}>
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </Button>
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Observed Requests" value={a?.total ?? 0} icon={<Activity className="h-4 w-4" />} loading={isLoading} />
        <StatCard label="2xx / 3xx Success" value={a?.success ?? 0} sublabel={`4xx: ${a?.clientErrors ?? 0} · 5xx: ${a?.serverErrors ?? 0}`} loading={isLoading} />
        <StatCard label="Avg Latency" value={a?.avgDurationMs !== null && a?.avgDurationMs !== undefined ? `${a.avgDurationMs} ms` : '—'} loading={isLoading} />
        <StatCard label="Transferred" value={formatBytes((a?.bytesIn ?? 0) + (a?.bytesOut ?? 0))} sublabel={`In ${formatBytes(a?.bytesIn)} · Out ${formatBytes(a?.bytesOut)}`} loading={isLoading} />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader className="pb-3 flex flex-col sm:flex-row gap-2 space-y-0">
            <Input
              placeholder="Filter by request path…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="flex-1"
            />
            <div className="w-full sm:w-52 shrink-0">
              <Select value={tunnelFilter} onValueChange={handleTunnelFilterChange}>
                <SelectTrigger aria-label="Filter by tunnel">
                  <SelectValue placeholder="All Tunnels" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Tunnels</SelectItem>
                  <SelectItem value="unmatched">Direct / Unmatched</SelectItem>
                  {(data?.tunnels || []).map((t) => (
                    <SelectItem key={t.id} value={t.id}>
                      {t.name} ({t.status})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto max-h-[540px]">
              <table className="w-full text-xs">
                <thead className="sticky top-0 border-b border-border bg-muted text-left text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 font-medium">Method</th>
                    <th className="px-3 py-2 font-medium">Host / Path</th>
                    <th className="px-3 py-2 font-medium">Status</th>
                    <th className="px-3 py-2 font-medium">Duration</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border font-mono">
                  {isLoading &&
                    [0, 1, 2, 3, 4].map((i) => (
                      <tr key={i}>
                        <td className="px-3 py-2.5"><Skeleton className="h-4 w-10" /></td>
                        <td className="px-3 py-2.5"><Skeleton className="h-4 w-48" /></td>
                        <td className="px-3 py-2.5"><Skeleton className="h-4 w-12" /></td>
                        <td className="px-3 py-2.5"><Skeleton className="h-4 w-14" /></td>
                      </tr>
                    ))}
                  {!isLoading && rows.map((r) => (
                    <tr
                      key={r.id}
                      onClick={() => setSelectedId(r.id)}
                      className={`cursor-pointer hover:bg-accent/50 ${selectedId === r.id ? 'bg-accent' : ''}`}
                    >
                      <td className="px-3 py-2 font-semibold">{r.method}</td>
                      <td className="px-3 py-2 truncate max-w-[260px]">
                        <span className="text-muted-foreground">{r.hostname}</span>
                        {r.path}
                        {tunnelFilter === 'all' && r.tunnelName && (
                          <span className="ml-2 rounded bg-primary/10 px-1.5 py-0.5 font-sans text-[10px] font-medium text-primary">
                            {r.tunnelName}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 font-sans">
                        <StatusBadge status={r.responseStatus ? String(r.responseStatus) : r.status} />
                      </td>
                      <td className="px-3 py-2 text-muted-foreground">{formatDuration(r.totalDurationMs)}</td>
                    </tr>
                  ))}
                  {!isLoading && rows.length === 0 && (
                    <tr>
                      <td colSpan={4} className="px-4 py-12 text-center text-muted-foreground font-sans">
                        No traffic observed yet. Configure a route under Infrastructure → Gateway.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader className="flex flex-row items-center justify-between pb-3">
            <div>
              <CardTitle>Request Details</CardTitle>
              <CardDescription>Captured content is rendered as escaped text only.</CardDescription>
            </div>
            {detail?.request && (
              <Button size="sm" variant="outline" loading={replayMutation.isPending} loadingText="Replaying…" onClick={() => replayMutation.mutate()}>
                <RotateCw className="h-3 w-3" /> Replay
              </Button>
            )}
          </CardHeader>
          <CardContent className="space-y-4 text-xs max-h-[540px] overflow-y-auto">
            {detailLoading && selectedId ? (
              <div className="space-y-3">
                <Skeleton className="h-20 w-full" />
                <Skeleton className="h-24 w-full" />
                <Skeleton className="h-24 w-full" />
              </div>
            ) : detail?.request ? (
              <>
                <div className="space-y-1 font-mono text-[11px] rounded border border-border p-2.5">
                  <p><span className="text-muted-foreground">URL:</span> {detail.request.sanitizedUrl}</p>
                  <p><span className="text-muted-foreground">Origin:</span> {detail.request.originUrl || '—'}</p>
                  <p><span className="text-muted-foreground">Ray ID:</span> {detail.request.cloudflareRayId || '—'}</p>
                  <p><span className="text-muted-foreground">Duration:</span> {formatDuration(detail.request.totalDurationMs)}</p>
                </div>
                <div>
                  <p className="font-medium mb-1">Request Headers (Redacted)</p>
                  <pre className="rounded border border-border bg-muted/40 p-2 text-[11px] overflow-x-auto whitespace-pre-wrap break-all">
                    {detail.request.sanitizedRequestHeaders || '{}'}
                  </pre>
                </div>
                <div>
                  <p className="font-medium mb-1">Response Headers (Redacted)</p>
                  <pre className="rounded border border-border bg-muted/40 p-2 text-[11px] overflow-x-auto whitespace-pre-wrap break-all">
                    {detail.request.sanitizedResponseHeaders || '{}'}
                  </pre>
                </div>
                {detail.requestBody && (
                  <div>
                    <p className="font-medium mb-1">Request Payload</p>
                    <pre className="rounded border border-border bg-muted/40 p-2 text-[11px] overflow-x-auto whitespace-pre-wrap break-all">
                      {detail.requestBody}
                    </pre>
                  </div>
                )}
                {detail.responseBody && (
                  <div>
                    <p className="font-medium mb-1">Response Body</p>
                    <pre className="rounded border border-border bg-muted/40 p-2 text-[11px] overflow-x-auto whitespace-pre-wrap break-all">
                      {detail.responseBody}
                    </pre>
                  </div>
                )}
              </>
            ) : (
              <p className="text-muted-foreground py-8 text-center">Select a request to inspect headers and payloads.</p>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
