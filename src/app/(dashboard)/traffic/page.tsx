'use client';

import React, { useEffect, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Activity, Copy, Download, Pause, Play, RefreshCw, RotateCw, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '@/lib/api-client';
import { formatBytes, formatDuration } from '@/lib/utils';
import { PageHeader, StatCard } from '@/components/shared/page-header';
import { DetailPanelSkeleton, QueryErrorBanner } from '@/components/shared/query-state';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { StatusBadge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';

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
    requestId?: string;
    correlationId?: string | null;
    method: string;
    hostname?: string;
    path?: string;
    originUrl?: string | null;
    sanitizedUrl?: string;
    responseStatus?: number | null;
    cloudflareRayId?: string | null;
    timeToFirstByteMs?: number | null;
    totalDurationMs?: number | null;
    clientIpMetadata?: string | null;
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

const METHOD_COLORS: Record<string, string> = {
  GET: 'text-emerald-500',
  POST: 'text-primary',
  PUT: 'text-amber-500',
  PATCH: 'text-amber-500',
  DELETE: 'text-destructive',
};

function formatMaybeJson(raw: string | null | undefined): string {
  if (!raw) return '—';
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

export default function TrafficInspectorPage() {
  const [search, setSearch] = useState('');
  const [tunnelFilter, setTunnelFilter] = useState('all');
  const [methodFilter, setMethodFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [livePaused, setLivePaused] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<'overview' | 'headers' | 'payload'>('overview');
  const [liveRows, setLiveRows] = useState<TrafficRow[]>([]);
  const [replayConfirmOpen, setReplayConfirmOpen] = useState(false);

  const { data, isLoading, isFetching, isError, error, refetch } = useQuery({
    queryKey: ['traffic-list', search, tunnelFilter, methodFilter, statusFilter],
    queryFn: () => {
      const params = new URLSearchParams();
      if (search) params.set('q', search);
      if (tunnelFilter !== 'all') params.set('tunnelId', tunnelFilter);
      if (methodFilter !== 'all') params.set('method', methodFilter);
      if (statusFilter !== 'all') params.set('status', statusFilter);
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
    refetchInterval: livePaused ? false : 5000,
  });

  // Never display stale detail records under a newly selected request
  const { data: detail, isLoading: detailLoading } = useQuery({
    queryKey: ['traffic-detail', selectedId],
    queryFn: () => apiFetch<TrafficDetail>(`/api/traffic?id=${selectedId}&includePayloads=true`),
    enabled: Boolean(selectedId),
    placeholderData: undefined,
  });

  const handleTunnelFilterChange = (value: string) => {
    setTunnelFilter(value);
    setLiveRows([]);
  };

  useEffect(() => {
    if (livePaused) return;
    const qs = tunnelFilter !== 'all' ? `?tunnelId=${encodeURIComponent(tunnelFilter)}` : '';
    const es = new EventSource(`/api/traffic/stream${qs}`);
    es.addEventListener('requests', (ev) => {
      try {
        const items = JSON.parse((ev as MessageEvent).data) as TrafficRow[];
        setLiveRows((prev) => {
          const seen = new Set(prev.map((r) => r.id));
          const fresh = items.filter((item) => !seen.has(item.id)).reverse();
          return [...fresh, ...prev].slice(0, 100);
        });
      } catch {
        // ignore
      }
    });
    return () => es.close();
  }, [tunnelFilter, livePaused]);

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
    onSuccess: () => {
      toast.success('Request replayed to local origin.');
      setReplayConfirmOpen(false);
    },
    onError: (err) => toast.error((err as Error).message),
  });

  const filteredLive = liveRows.filter((r) => {
    if (methodFilter !== 'all' && r.method !== methodFilter) return false;
    if (statusFilter === 'errors' && (r.responseStatus ?? 0) < 400) return false;
    if (statusFilter === 'slow' && (r.totalDurationMs ?? 0) < 500) return false;
    return true;
  });

  const rows =
    filteredLive.length > 0 && !search
      ? [...filteredLive, ...(data?.requests || []).filter((r) => !filteredLive.some((l) => l.id === r.id))].slice(0, 100)
      : data?.requests || [];

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(rows, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `connect-traffic-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success(`Exported ${rows.length} request metadata record(s).`);
  };

  const handleCopyCurl = () => {
    const r = detail?.request;
    if (!r) return;
    const cmd = `curl -X ${r.method} "${r.sanitizedUrl || `http://${r.hostname || '127.0.0.1'}${r.path || '/'}`}"`;
    void navigator.clipboard.writeText(cmd);
    toast.success('Copied cURL command.');
  };

  const a = data?.analytics;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Traffic Inspector"
        description="Gateway-observed HTTP requests with per-tunnel filtering, redacted headers, encrypted opt-in payloads, and SSE live streaming."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant={livePaused ? 'outline' : 'secondary'} onClick={() => setLivePaused((v) => !v)}>
              {livePaused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
              {livePaused ? 'Resume Live' : 'Pause Live'}
            </Button>
            <Button size="sm" variant="outline" onClick={() => setLiveRows([])}>
              <Trash2 className="h-3.5 w-3.5" /> Clear Live
            </Button>
            <Button size="sm" variant="outline" onClick={handleExportJson} disabled={rows.length === 0}>
              <Download className="h-3.5 w-3.5" /> Export JSON
            </Button>
            <Button size="sm" variant="outline" loading={isFetching && !isLoading} loadingText="Refreshing…" onClick={() => refetch()}>
              <RefreshCw className="h-3.5 w-3.5" /> Refresh
            </Button>
          </div>
        }
      />

      {isError && (
        <QueryErrorBanner
          message={(error as Error)?.message || 'Failed to load traffic requests.'}
          onRetry={() => void refetch()}
          retrying={isFetching}
        />
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Observed Requests" value={a?.total ?? 0} icon={<Activity className="h-4 w-4" />} loading={isLoading} />
        <StatCard label="2xx / 3xx Success" value={a?.success ?? 0} sublabel={`4xx: ${a?.clientErrors ?? 0} · 5xx: ${a?.serverErrors ?? 0}`} loading={isLoading} />
        <StatCard label="Avg Latency" value={a?.avgDurationMs !== null && a?.avgDurationMs !== undefined ? `${a.avgDurationMs} ms` : '—'} loading={isLoading} />
        <StatCard label="Transferred" value={formatBytes((a?.bytesIn ?? 0) + (a?.bytesOut ?? 0))} sublabel={`In ${formatBytes(a?.bytesIn)} · Out ${formatBytes(a?.bytesOut)}`} loading={isLoading} />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader className="pb-3 space-y-2">
            <div className="flex flex-col sm:flex-row gap-2">
              <Input
                placeholder="Filter by request path…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="flex-1"
              />
              <div className="w-full sm:w-48 shrink-0">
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
            </div>
            <div className="flex flex-wrap gap-2">
              <div className="w-32">
                <Select value={methodFilter} onValueChange={setMethodFilter}>
                  <SelectTrigger className="h-8 text-xs" aria-label="Filter by method">
                    <SelectValue placeholder="Method" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Methods</SelectItem>
                    {['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'].map((m) => (
                      <SelectItem key={m} value={m}>{m}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="w-36">
                <Select value={statusFilter} onValueChange={setStatusFilter}>
                  <SelectTrigger className="h-8 text-xs" aria-label="Filter by status">
                    <SelectValue placeholder="Status" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Statuses</SelectItem>
                    <SelectItem value="errors">Errors (4xx/5xx)</SelectItem>
                    <SelectItem value="slow">Slow (≥500 ms)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <span className="ml-auto inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
                <span className={`h-2 w-2 rounded-full ${livePaused ? 'bg-amber-500' : 'bg-emerald-500 animate-pulse'}`} />
                {livePaused ? 'Paused' : 'Live SSE'}
              </span>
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
                  {!isLoading &&
                    rows.map((r) => (
                      <tr
                        key={r.id}
                        onClick={() => setSelectedId(r.id)}
                        className={`cursor-pointer hover:bg-accent/50 ${selectedId === r.id ? 'bg-accent' : ''}`}
                      >
                        <td className={`px-3 py-2 font-semibold ${METHOD_COLORS[r.method] || ''}`}>{r.method}</td>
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
                        No matching traffic observed yet. Enable Traffic Inspection on a tunnel hostname to route requests through Connect Gateway.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader className="flex flex-row items-center justify-between pb-3 gap-2">
            <div>
              <CardTitle>Request Details</CardTitle>
              <CardDescription>Escaped text only; secrets redacted.</CardDescription>
            </div>
            {detail?.request && (
              <div className="flex gap-1.5">
                <Button size="icon" variant="ghost" className="h-8 w-8" onClick={handleCopyCurl} title="Copy cURL">
                  <Copy className="h-3.5 w-3.5" />
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  loading={replayMutation.isPending}
                  loadingText="Replaying…"
                  onClick={() => {
                    const isMutating = !['GET', 'HEAD', 'OPTIONS'].includes(detail.request.method);
                    if (isMutating) setReplayConfirmOpen(true);
                    else replayMutation.mutate();
                  }}
                >
                  <RotateCw className="h-3 w-3" /> Replay
                </Button>
              </div>
            )}
          </CardHeader>
          <CardContent className="space-y-4 text-xs max-h-[540px] overflow-y-auto">
            {detail?.request && (
              <div className="flex gap-1 border-b border-border pb-2">
                {(['overview', 'headers', 'payload'] as const).map((tab) => (
                  <button
                    key={tab}
                    onClick={() => setDetailTab(tab)}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-medium capitalize transition-colors ${
                      detailTab === tab
                        ? 'bg-primary text-primary-foreground'
                        : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {tab}
                  </button>
                ))}
              </div>
            )}

            {detailLoading && selectedId ? (
              <DetailPanelSkeleton />
            ) : detail?.request ? (
              <>
                {detailTab === 'overview' && (
                  <div className="space-y-1.5 font-mono text-[11px] rounded border border-border p-3">
                    <p><span className="text-muted-foreground">Method:</span> {detail.request.method}</p>
                    <p className="break-all"><span className="text-muted-foreground">URL:</span> {detail.request.sanitizedUrl}</p>
                    <p className="break-all"><span className="text-muted-foreground">Origin:</span> {detail.request.originUrl || '—'}</p>
                    <p><span className="text-muted-foreground">Status:</span> {detail.request.responseStatus ?? '—'}</p>
                    <p><span className="text-muted-foreground">TTFB:</span> {formatDuration(detail.request.timeToFirstByteMs)}</p>
                    <p><span className="text-muted-foreground">Total:</span> {formatDuration(detail.request.totalDurationMs)}</p>
                    <p><span className="text-muted-foreground">Ray ID:</span> {detail.request.cloudflareRayId || '—'}</p>
                    <p><span className="text-muted-foreground">Client IP:</span> {detail.request.clientIpMetadata || '—'}</p>
                  </div>
                )}

                {detailTab === 'headers' && (
                  <div className="space-y-3">
                    <div>
                      <p className="font-medium mb-1">Request Headers (Redacted)</p>
                      <pre className="rounded border border-border bg-muted/40 p-2 text-[11px] overflow-x-auto whitespace-pre-wrap break-all">
                        {formatMaybeJson(detail.request.sanitizedRequestHeaders)}
                      </pre>
                    </div>
                    <div>
                      <p className="font-medium mb-1">Response Headers (Redacted)</p>
                      <pre className="rounded border border-border bg-muted/40 p-2 text-[11px] overflow-x-auto whitespace-pre-wrap break-all">
                        {formatMaybeJson(detail.request.sanitizedResponseHeaders)}
                      </pre>
                    </div>
                  </div>
                )}

                {detailTab === 'payload' && (
                  <div className="space-y-3">
                    <div>
                      <p className="font-medium mb-1">Request Payload</p>
                      <pre className="rounded border border-border bg-muted/40 p-2 text-[11px] overflow-x-auto whitespace-pre-wrap break-all">
                        {detail.requestBody ? formatMaybeJson(detail.requestBody) : 'Not captured by active policy.'}
                      </pre>
                    </div>
                    <div>
                      <p className="font-medium mb-1">Response Body</p>
                      <pre className="rounded border border-border bg-muted/40 p-2 text-[11px] overflow-x-auto whitespace-pre-wrap break-all">
                        {detail.responseBody ? formatMaybeJson(detail.responseBody) : 'Not captured by active policy.'}
                      </pre>
                    </div>
                  </div>
                )}
              </>
            ) : (
              <p className="text-muted-foreground py-8 text-center">Select a request to inspect details, headers, and payloads.</p>
            )}
          </CardContent>
        </Card>
      </div>

      {/* State-changing replay confirmation */}
      <AlertDialog open={replayConfirmOpen} onOpenChange={setReplayConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Confirm state-changing replay?</AlertDialogTitle>
            <AlertDialogDescription>
              Replaying <strong className="font-mono">{detail?.request.method} {detail?.request.path}</strong> may modify data on the local origin (<span className="font-mono">{detail?.request.originUrl}</span>).
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button variant="outline" onClick={() => setReplayConfirmOpen(false)}>Cancel</Button>
            <Button loading={replayMutation.isPending} loadingText="Replaying…" onClick={() => replayMutation.mutate()}>
              Confirm Replay
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
