'use client';

import React, { use, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Activity,
  ArrowLeft,
  CheckCircle2,
  ExternalLink,
  Eye,
  EyeOff,
  Play,
  RotateCw,
  Square,
  Terminal,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '@/lib/api-client';
import { formatBytes, formatRelativeTime } from '@/lib/utils';
import { PageHeader, StatCard } from '@/components/shared/page-header';
import { ChartSkeleton, QueryErrorBanner } from '@/components/shared/query-state';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { StatusBadge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';

interface TunnelDetailResponse {
  tunnel: {
    id: string;
    remoteTunnelId: string;
    name: string;
    status: string;
    configSrc: string;
    lastSyncedAt: string | null;
  };
  account: { id: string; name: string; remoteAccountId: string } | null;
  hostnames: Array<{
    id: string;
    hostname: string;
    pathPattern: string | null;
    serviceUrl: string;
    originalServiceUrl: string | null;
    gatewayEnabled: boolean;
    managedDnsRecordId: string | null;
  }>;
  versions: Array<{
    id: string;
    version: number;
    changeSummary: string | null;
    source: string;
    createdAt: string;
  }>;
  localConnector: {
    id: string;
    connectorKey: string;
    status: string;
    pid: number | null;
    version: string | null;
    lastError: string | null;
    logTail: string | null;
  } | null;
  remoteConnectors: Array<{
    id: string;
    remoteConnectorId: string;
    clientVersion: string | null;
    status: string;
    openedAt: string | null;
  }>;
  stages: Array<{ key: string; label: string; ok: boolean }>;
  analytics: {
    totalRequests: number;
    successCount: number;
    errorCount: number;
    errorRatePercent: number;
    bytesIn: number;
    bytesOut: number;
    avgDurationMs: number | null;
    p50DurationMs: number | null;
    p95DurationMs: number | null;
    p99DurationMs: number | null;
    timeline: Array<{ time: string; requests: number; errors: number }>;
  };
  recentTraffic: Array<{
    id: string;
    method: string;
    hostname: string;
    path: string;
    responseStatus: number | null;
    totalDurationMs: number | null;
    status: string;
    createdAt: string;
  }>;
}

export default function TunnelDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const qc = useQueryClient();
  const [busyHostId, setBusyHostId] = useState<string | null>(null);
  const [busyConnAction, setBusyConnAction] = useState<string | null>(null);

  const { data, isLoading, isFetching, isError, error, refetch } = useQuery({
    queryKey: ['cf-tunnel-detail', id],
    queryFn: () => apiFetch<TunnelDetailResponse>(`/api/cloudflare/tunnels/${id}`),
    refetchInterval: 8_000,
    placeholderData: undefined,
  });

  const toggleInspection = useMutation({
    mutationFn: (payload: { hostnameId: string; enabled: boolean }) => {
      setBusyHostId(payload.hostnameId);
      return apiFetch(`/api/cloudflare/tunnels/${id}`, {
        method: 'POST',
        body: JSON.stringify({ action: 'toggle_inspection', ...payload }),
      });
    },
    onSuccess: (_res, vars) => {
      toast.success(
        vars.enabled
          ? 'Traffic Inspection enabled (requests now flow via Connect Gateway).'
          : 'Traffic Inspection disabled (original origin restored).',
      );
      void qc.invalidateQueries({ queryKey: ['cf-tunnel-detail', id] });
      void qc.invalidateQueries({ queryKey: ['cf-tunnels'] });
      void qc.invalidateQueries({ queryKey: ['gateway-routes'] });
    },
    onError: (err) => toast.error((err as Error).message),
    onSettled: () => setBusyHostId(null),
  });

  const connectorAction = useMutation({
    mutationFn: (action: 'start_connector' | 'stop_connector' | 'restart_connector') => {
      if (!data?.localConnector) throw new Error('No local connector registered.');
      setBusyConnAction(action);
      return apiFetch('/api/infrastructure/cloudflared', {
        method: 'POST',
        body: JSON.stringify({ action, connectorServiceId: data.localConnector.id }),
      });
    },
    onSuccess: (_res, action) => {
      toast.success(
        action === 'start_connector'
          ? 'Connector started.'
          : action === 'stop_connector'
            ? 'Connector stopped.'
            : 'Connector restarted.',
      );
      void qc.invalidateQueries({ queryKey: ['cf-tunnel-detail', id] });
      void qc.invalidateQueries({ queryKey: ['cf-tunnels'] });
    },
    onError: (err) => toast.error((err as Error).message),
    onSettled: () => setBusyConnAction(null),
  });

  const conn = data?.localConnector;
  const connRunning = conn?.status === 'running';

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <Link href="/cloudflare/tunnels" className="inline-flex items-center gap-1 hover:text-foreground">
          <ArrowLeft className="h-3.5 w-3.5" /> Back to Tunnels
        </Link>
      </div>

      <PageHeader
        title={isLoading ? 'Loading tunnel…' : data?.tunnel.name || 'Tunnel Details'}
        description={
          data
            ? `${data.tunnel.remoteTunnelId}${data.account ? ` · ${data.account.name}` : ''} · config: ${data.tunnel.configSrc}`
            : 'Inspect deployment stages, traffic inspection routing, connector logs, and live metrics.'
        }
        actions={
          conn && (
            <div className="flex items-center gap-2">
              {connRunning ? (
                <>
                  <Button
                    size="sm"
                    variant="outline"
                    loading={busyConnAction === 'restart_connector'}
                    loadingText="Restarting…"
                    onClick={() => connectorAction.mutate('restart_connector')}
                  >
                    <RotateCw className="h-3.5 w-3.5" /> Restart Connector
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    loading={busyConnAction === 'stop_connector'}
                    loadingText="Stopping…"
                    onClick={() => connectorAction.mutate('stop_connector')}
                  >
                    <Square className="h-3.5 w-3.5" /> Stop
                  </Button>
                </>
              ) : (
                <Button
                  size="sm"
                  loading={busyConnAction === 'start_connector'}
                  loadingText="Starting…"
                  onClick={() => connectorAction.mutate('start_connector')}
                >
                  <Play className="h-3.5 w-3.5" /> Start Connector
                </Button>
              )}
              <Button size="sm" variant="outline" asChild>
                <Link href="/traffic">
                  <Activity className="h-3.5 w-3.5" /> Traffic Inspector
                </Link>
              </Button>
            </div>
          )
        }
      />

      {isError && (
        <QueryErrorBanner
          message={(error as Error)?.message || 'Failed to load tunnel details.'}
          onRetry={() => void refetch()}
          retrying={isFetching}
        />
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Requests (24h)" value={data?.analytics.totalRequests ?? 0} sublabel={`Error rate: ${data?.analytics.errorRatePercent ?? 0}%`} loading={isLoading} />
        <StatCard
          label="Avg / P95 Latency"
          value={data?.analytics.avgDurationMs !== null && data?.analytics.avgDurationMs !== undefined ? `${data.analytics.avgDurationMs} ms` : '—'}
          sublabel={data?.analytics.p95DurationMs !== null && data?.analytics.p95DurationMs !== undefined ? `P95: ${data.analytics.p95DurationMs} ms · P99: ${data.analytics.p99DurationMs ?? '—'} ms` : 'No samples'}
          loading={isLoading}
        />
        <StatCard label="Bandwidth (24h)" value={formatBytes((data?.analytics.bytesIn ?? 0) + (data?.analytics.bytesOut ?? 0))} sublabel={`In ${formatBytes(data?.analytics.bytesIn)} · Out ${formatBytes(data?.analytics.bytesOut)}`} loading={isLoading} />
        <StatCard label="Edge Connectors" value={data?.remoteConnectors.filter((c) => c.status === 'connected').length ?? 0} sublabel={`Local: ${conn?.status || 'unregistered'}${conn?.pid ? ` (PID ${conn.pid})` : ''}`} loading={isLoading} />
      </div>

      {/* Hostnames & Traffic Inspection */}
      <Card>
        <CardHeader>
          <CardTitle>Public Hostnames &amp; Traffic Inspection</CardTitle>
          <CardDescription>
            Enabling Traffic Inspection routes traffic through Connect Gateway (Internet → Cloudflare → cloudflared → Connect Gateway → Local App). Disabling restores the original origin.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="space-y-2.5">
              <Skeleton className="h-14 w-full" />
              <Skeleton className="h-14 w-full" />
            </div>
          ) : data?.hostnames && data.hostnames.length > 0 ? (
            <div className="divide-y divide-border text-xs">
              {data.hostnames.map((h) => (
                <div key={h.id} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <a
                        href={`https://${h.hostname}${h.pathPattern || ''}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-mono font-medium text-primary hover:underline inline-flex items-center gap-1"
                      >
                        https://{h.hostname}{h.pathPattern || ''}
                        <ExternalLink className="h-3 w-3" />
                      </a>
                      {h.gatewayEnabled ? (
                        <StatusBadge status="active" />
                      ) : (
                        <StatusBadge status="inactive" />
                      )}
                    </div>
                    <p className="font-mono text-[11px] text-muted-foreground break-all">
                      {h.gatewayEnabled
                        ? `Inspected via ${h.serviceUrl} → original origin ${h.originalServiceUrl || '—'}`
                        : `Direct origin: ${h.serviceUrl}`}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant={h.gatewayEnabled ? 'outline' : 'default'}
                    loading={busyHostId === h.id}
                    loadingText={h.gatewayEnabled ? 'Restoring…' : 'Enabling…'}
                    onClick={() => toggleInspection.mutate({ hostnameId: h.id, enabled: !h.gatewayEnabled })}
                  >
                    {h.gatewayEnabled ? (
                      <><EyeOff className="h-3.5 w-3.5" /> Disable Inspection</>
                    ) : (
                      <><Eye className="h-3.5 w-3.5" /> Enable Traffic Inspection</>
                    )}
                  </Button>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground py-4">No public hostnames configured for this tunnel.</p>
          )}
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* Per-tunnel traffic chart */}
        <Card className="lg:col-span-2">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Request Volume (24h)</CardTitle>
            <CardDescription>Gateway-observed requests and errors for this tunnel</CardDescription>
          </CardHeader>
          <CardContent>
            {isLoading ? (
              <ChartSkeleton height={200} />
            ) : data?.analytics.timeline && data.analytics.timeline.length > 0 ? (
              <div className="h-[200px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={data.analytics.timeline} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="currentColor" opacity={0.1} />
                    <XAxis dataKey="time" tick={{ fontSize: 10 }} stroke="currentColor" opacity={0.5} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 10 }} stroke="currentColor" opacity={0.5} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: 'hsl(var(--card))',
                        borderColor: 'hsl(var(--border))',
                        borderRadius: '8px',
                        fontSize: '12px',
                      }}
                    />
                    <Area type="monotone" dataKey="requests" stroke="#2584f0" fill="#2584f0" fillOpacity={0.2} name="Requests" />
                    <Area type="monotone" dataKey="errors" stroke="#ef4444" fill="transparent" name="Errors" />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <div className="flex h-[200px] items-center justify-center rounded-md border border-dashed border-border text-xs text-muted-foreground px-4 text-center">
                No traffic recorded for this tunnel yet. Enable Traffic Inspection on a hostname above to capture requests.
              </div>
            )}
          </CardContent>
        </Card>

        {/* Deployment Stages Checklist */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Deployment Stages</CardTitle>
            <CardDescription>Live verification across all 7 stages</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            {isLoading ? (
              <div className="space-y-2">
                {[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-6 w-full" />)}
              </div>
            ) : (
              (data?.stages ?? []).map((stage) => (
                <div key={stage.key} className="flex items-center justify-between gap-2 rounded border border-border px-2.5 py-1.5">
                  <span>{stage.label}</span>
                  {stage.ok ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0" />
                  ) : (
                    <XCircle className="h-4 w-4 text-muted-foreground shrink-0" />
                  )}
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>

      {/* Connector Logs & Config History */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm flex items-center gap-2">
              <Terminal className="h-4 w-4" /> Connector Logs
            </CardTitle>
            <CardDescription className="font-mono text-[11px]">
              {conn ? `${conn.connectorKey}${conn.version ? ` · v${conn.version}` : ''}` : 'No local connector registered'}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <pre className="max-h-72 overflow-auto rounded-md border border-border bg-muted/40 p-3 font-mono text-[11px] whitespace-pre-wrap break-all">
              {conn?.logTail || 'No connector log output recorded yet.'}
            </pre>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Configuration History</CardTitle>
            <CardDescription>Tracked ingress revisions and inspection toggles</CardDescription>
          </CardHeader>
          <CardContent className="divide-y divide-border text-xs max-h-72 overflow-y-auto">
            {data?.versions && data.versions.length > 0 ? (
              data.versions.map((v) => (
                <div key={v.id} className="py-2 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-mono font-medium">v{v.version} · {v.source}</p>
                    <p className="text-muted-foreground text-[11px]">{v.changeSummary || 'Configuration updated'}</p>
                  </div>
                  <span className="text-[11px] text-muted-foreground shrink-0">{formatRelativeTime(v.createdAt)}</span>
                </div>
              ))
            ) : (
              <p className="text-muted-foreground py-6 text-center">No configuration versions recorded yet.</p>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
