'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Activity,
  AlertTriangle,
  Cloud,
  FolderGit2,
  HeartPulse,
  Network,
  Plus,
  RefreshCw,
  Server,
  Stethoscope,
  Terminal,
  Zap,
} from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
import { formatBytes, formatDuration, formatRelativeTime } from '@/lib/utils';
import { PageHeader, StatCard } from '@/components/shared/page-header';
import { ChartSkeleton, QueryErrorBanner } from '@/components/shared/query-state';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { StatusBadge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

interface ChartSlice {
  name: string;
  value: number;
  fill: string;
}

interface OverviewResponse {
  range: string;
  metrics: {
    totalProjects: number;
    runningProjects: number;
    cloudflareConnections: number;
    cloudflareAccounts: number;
    zones: number;
    totalTunnels: number;
    activeTunnels: number;
    degradedTunnels: number;
    inactiveTunnels: number;
    activeConnectors: number;
    quickTunnels: number;
    runningQuickTunnels: number;
    totalMonitors: number;
    healthyMonitors: number;
    downMonitors: number;
    openIncidents: number;
    totalTrafficRequests: number;
    rangeTrafficRequests: number;
    requestsPerMinute: number;
    errorRatePercent: number;
    bytesIn: number;
    bytesOut: number;
    totalApiRequests: number;
    avgTrafficDurationMs: number | null;
    p50DurationMs: number | null;
    p95DurationMs: number | null;
    p99DurationMs: number | null;
    dbSizeBytes: number;
    unreadNotifications: number;
  };
  charts: {
    trafficOverTime: Array<{ label: string; requests: number; errors: number; bytesIn: number; bytesOut: number }>;
    statusDistribution: ChartSlice[];
    tunnelTraffic: Array<{ name: string; requests: number; errors: number }>;
    apiActivity: Array<{ label: string; success: number; failed: number; rateLimited: number }>;
    tunnelHealth: ChartSlice[];
    storageBreakdown: ChartSlice[];
    jobActivity: ChartSlice[];
  };
  gateway: {
    status: string;
    listenHost: string;
    listenPort: number;
    activeConnections: number;
    droppedLogCount: number;
  };
  cloudflared: {
    installed: boolean;
    version: string | null;
    installMethod: string;
  };
  tunnelSummaries: Array<{
    id: string;
    name: string;
    status: string;
    configSrc: string;
    lastSyncedAt: string | null;
  }>;
  activeIncidents: Array<{
    id: string;
    monitorId: string;
    severity: string;
    failureReason: string | null;
    startedAt: string;
  }>;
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
  recentFailures: Array<{
    id: string;
    method: string;
    hostname: string;
    path: string;
    responseStatus: number | null;
    status: string;
    createdAt: string;
  }>;
  recentApiLogs: Array<{
    id: string;
    method: string;
    endpoint: string;
    operation: string;
    responseStatus: number | null;
    durationMs: number | null;
    status: string;
    createdAt: string;
  }>;
}

function EmptyChart({ text }: { text: string }) {
  return (
    <div className="flex h-[210px] items-center justify-center rounded-md border border-dashed border-border text-center px-4">
      <p className="text-xs text-muted-foreground">{text}</p>
    </div>
  );
}

export default function DashboardOverviewPage() {
  const [range, setRange] = useState('24h');
  const [autoRefresh, setAutoRefresh] = useState(true);

  const { data, isLoading, isFetching, isError, error, refetch } = useQuery({
    queryKey: ['dashboard-overview', range],
    queryFn: () => apiFetch<OverviewResponse>(`/api/dashboard/overview?range=${range}`),
    refetchInterval: autoRefresh ? 10_000 : false,
  });

  const m = data?.metrics;
  const c = data?.charts;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Overview"
        description="Live analytics for your local projects, Cloudflare tunnels, health monitors, and HTTP gateway."
        actions={
          <>
            <div className="w-28">
              <Select value={range} onValueChange={setRange}>
                <SelectTrigger className="h-8 text-xs" aria-label="Time range">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="1h">Last 1h</SelectItem>
                  <SelectItem value="24h">Last 24h</SelectItem>
                  <SelectItem value="7d">Last 7d</SelectItem>
                  <SelectItem value="30d">Last 30d</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <Button
              variant={autoRefresh ? 'secondary' : 'outline'}
              size="sm"
              onClick={() => setAutoRefresh((v) => !v)}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isFetching && !isLoading ? 'animate-spin' : ''}`} />
              {autoRefresh ? 'Live' : 'Paused'}
            </Button>
            <Button variant="outline" size="sm" asChild>
              <Link href="/quick-tunnels"><Zap className="h-3.5 w-3.5" /> Quick Tunnel</Link>
            </Button>
            <Button variant="outline" size="sm" asChild>
              <Link href="/cloudflare/accounts"><Cloud className="h-3.5 w-3.5" /> Cloudflare</Link>
            </Button>
            <Button size="sm" asChild>
              <Link href="/projects"><Plus className="h-3.5 w-3.5" /> Add Project</Link>
            </Button>
          </>
        }
      />

      {isError && (
        <QueryErrorBanner
          message={(error as Error)?.message || 'Unable to load dashboard overview.'}
          onRetry={() => void refetch()}
          retrying={isFetching}
        />
      )}

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard
          label="Cloudflare Tunnels"
          value={m?.totalTunnels ?? 0}
          sublabel={`${m?.activeTunnels ?? 0} healthy · ${m?.degradedTunnels ?? 0} degraded · ${m?.activeConnectors ?? 0} conn`}
          icon={<Network className="h-4 w-4" />}
          loading={isLoading}
        />
        <StatCard
          label={`Requests (${range})`}
          value={m?.rangeTrafficRequests ?? 0}
          sublabel={`${m?.requestsPerMinute ?? 0} rpm · ${m?.errorRatePercent ?? 0}% error rate`}
          icon={<Activity className="h-4 w-4" />}
          loading={isLoading}
        />
        <StatCard
          label="Latency (Avg / P95)"
          value={m?.avgTrafficDurationMs !== null && m?.avgTrafficDurationMs !== undefined ? `${m.avgTrafficDurationMs} ms` : '—'}
          sublabel={
            m?.p95DurationMs !== null && m?.p95DurationMs !== undefined
              ? `P50 ${m.p50DurationMs ?? '—'} · P95 ${m.p95DurationMs} · P99 ${m.p99DurationMs ?? '—'} ms`
              : 'No latency samples yet'
          }
          icon={<HeartPulse className="h-4 w-4" />}
          loading={isLoading}
        />
        <StatCard
          label="Local Projects & Bandwidth"
          value={`${m?.runningProjects ?? 0} / ${m?.totalProjects ?? 0}`}
          sublabel={`In ${formatBytes(m?.bytesIn)} · Out ${formatBytes(m?.bytesOut)}`}
          icon={<FolderGit2 className="h-4 w-4" />}
          loading={isLoading}
        />
      </div>

      {/* Infrastructure Strip */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        <Card>
          <CardContent className="flex items-center justify-between p-4">
            <div className="flex items-center gap-3">
              <Terminal className="h-4 w-4 text-primary" />
              <div>
                <p className="text-xs font-medium">cloudflared</p>
                {isLoading ? (
                  <Skeleton className="mt-1 h-3.5 w-28" />
                ) : (
                  <p className="text-[11px] text-muted-foreground font-mono">
                    {data?.cloudflared.installed
                      ? `v${data.cloudflared.version} (${data.cloudflared.installMethod})`
                      : 'Not installed'}
                  </p>
                )}
              </div>
            </div>
            {isLoading ? (
              <Skeleton className="h-5 w-14 rounded-full" />
            ) : (
              <StatusBadge status={data?.cloudflared.installed ? 'active' : 'warn'} />
            )}
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex items-center justify-between p-4">
            <div className="flex items-center gap-3">
              <Server className="h-4 w-4 text-primary" />
              <div>
                <p className="text-xs font-medium">HTTP Gateway</p>
                {isLoading ? (
                  <Skeleton className="mt-1 h-3.5 w-36" />
                ) : (
                  <p className="text-[11px] text-muted-foreground font-mono">
                    {data?.gateway.listenHost}:{data?.gateway.listenPort} · {data?.gateway.activeConnections ?? 0} active
                  </p>
                )}
              </div>
            </div>
            {isLoading ? (
              <Skeleton className="h-5 w-16 rounded-full" />
            ) : (
              <StatusBadge status={data?.gateway.status} />
            )}
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex items-center justify-between p-4">
            <div>
              <p className="text-xs font-medium">Cloudflare & Monitors</p>
              {isLoading ? (
                <Skeleton className="mt-1 h-3.5 w-44" />
              ) : (
                <p className="text-[11px] text-muted-foreground">
                  {m?.cloudflareAccounts ?? 0} accounts · {m?.zones ?? 0} domains · {m?.healthyMonitors ?? 0}/{m?.totalMonitors ?? 0} up
                </p>
              )}
            </div>
            <Button variant="ghost" size="sm" asChild>
              <Link href="/devtools/diagnostics"><Stethoscope className="h-3.5 w-3.5" /> Doctor</Link>
            </Button>
          </CardContent>
        </Card>
      </div>

      {/* Primary Charts Row */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Traffic Overview</CardTitle>
            <CardDescription>Gateway-observed requests and errors ({range})</CardDescription>
          </CardHeader>
          <CardContent>
            {isLoading ? (
              <ChartSkeleton height={210} />
            ) : c?.trafficOverTime && c.trafficOverTime.length > 0 ? (
              <div className="h-[210px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={c.trafficOverTime} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
                    <defs>
                      <linearGradient id="reqFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#2584f0" stopOpacity={0.35} />
                        <stop offset="95%" stopColor="#2584f0" stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="currentColor" opacity={0.1} />
                    <XAxis dataKey="label" tick={{ fontSize: 10 }} stroke="currentColor" opacity={0.5} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 10 }} stroke="currentColor" opacity={0.5} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: 'hsl(var(--card))',
                        borderColor: 'hsl(var(--border))',
                        borderRadius: '8px',
                        fontSize: '12px',
                      }}
                    />
                    <Area type="monotone" dataKey="requests" stroke="#2584f0" fill="url(#reqFill)" strokeWidth={2} name="Requests" />
                    <Area type="monotone" dataKey="errors" stroke="#ef4444" fill="transparent" strokeWidth={1.5} name="Errors" />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <EmptyChart text="No gateway-observed HTTP traffic in this time range. Enable Traffic Inspection on a tunnel hostname to capture real metrics." />
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">HTTP Response Status</CardTitle>
            <CardDescription>Distribution by status class ({range})</CardDescription>
          </CardHeader>
          <CardContent>
            {isLoading ? (
              <ChartSkeleton height={210} />
            ) : c?.statusDistribution && c.statusDistribution.length > 0 ? (
              <div className="h-[210px] w-full flex flex-col">
                <ResponsiveContainer width="100%" height={170}>
                  <PieChart>
                    <Pie data={c.statusDistribution} dataKey="value" nameKey="name" innerRadius={48} outerRadius={70} paddingAngle={2}>
                      {c.statusDistribution.map((s) => (
                        <Cell key={s.name} fill={s.fill} />
                      ))}
                    </Pie>
                    <Tooltip
                      contentStyle={{
                        backgroundColor: 'hsl(var(--card))',
                        borderColor: 'hsl(var(--border))',
                        borderRadius: '8px',
                        fontSize: '12px',
                      }}
                    />
                  </PieChart>
                </ResponsiveContainer>
                <div className="flex flex-wrap justify-center gap-3 text-[11px]">
                  {c.statusDistribution.map((s) => (
                    <span key={s.name} className="inline-flex items-center gap-1.5">
                      <span className="h-2 w-2 rounded-full" style={{ backgroundColor: s.fill }} />
                      <span className="font-mono">{s.name}: {s.value}</span>
                    </span>
                  ))}
                </div>
              </div>
            ) : (
              <EmptyChart text="No HTTP status data recorded yet." />
            )}
          </CardContent>
        </Card>
      </div>

      {/* Secondary Charts Row */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Cloudflare API Activity</CardTitle>
            <CardDescription>{m?.totalApiRequests ?? 0} total logged outbound requests</CardDescription>
          </CardHeader>
          <CardContent>
            {isLoading ? (
              <ChartSkeleton height={180} />
            ) : c?.apiActivity && c.apiActivity.length > 0 ? (
              <div className="h-[180px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={c.apiActivity} margin={{ top: 8, right: 8, left: -24, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="currentColor" opacity={0.1} />
                    <XAxis dataKey="label" tick={{ fontSize: 9 }} stroke="currentColor" opacity={0.5} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 10 }} stroke="currentColor" opacity={0.5} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: 'hsl(var(--card))',
                        borderColor: 'hsl(var(--border))',
                        borderRadius: '8px',
                        fontSize: '12px',
                      }}
                    />
                    <Bar dataKey="success" stackId="a" fill="#10b981" name="Success" />
                    <Bar dataKey="failed" stackId="a" fill="#ef4444" name="Failed" />
                    <Bar dataKey="rateLimited" stackId="a" fill="#f59e0b" name="Rate Limited" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <EmptyChart text="No Cloudflare API activity in this range." />
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Traffic by Tunnel</CardTitle>
            <CardDescription>Request volume comparison</CardDescription>
          </CardHeader>
          <CardContent>
            {isLoading ? (
              <ChartSkeleton height={180} />
            ) : c?.tunnelTraffic && c.tunnelTraffic.length > 0 ? (
              <div className="h-[180px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={c.tunnelTraffic} layout="vertical" margin={{ top: 4, right: 12, left: 10, bottom: 0 }}>
                    <XAxis type="number" allowDecimals={false} tick={{ fontSize: 10 }} stroke="currentColor" opacity={0.5} />
                    <YAxis type="category" dataKey="name" width={90} tick={{ fontSize: 10 }} stroke="currentColor" opacity={0.7} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: 'hsl(var(--card))',
                        borderColor: 'hsl(var(--border))',
                        borderRadius: '8px',
                        fontSize: '12px',
                      }}
                    />
                    <Bar dataKey="requests" fill="#2584f0" radius={[0, 4, 4, 0]} name="Requests" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <EmptyChart text="No tunnel-scoped traffic recorded yet." />
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Storage Breakdown</CardTitle>
            <CardDescription>Database, logs, payloads & backups</CardDescription>
          </CardHeader>
          <CardContent>
            {isLoading ? (
              <ChartSkeleton height={180} />
            ) : (
              <div className="space-y-3 pt-2 text-xs">
                {(c?.storageBreakdown ?? []).map((item) => {
                  const total = Math.max(
                    1,
                    (c?.storageBreakdown ?? []).reduce((sum, x) => sum + x.value, 0),
                  );
                  const pct = Math.min(100, Math.round((item.value / total) * 100));
                  return (
                    <div key={item.name} className="space-y-1">
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">{item.name}</span>
                        <span className="font-mono">{formatBytes(item.value)}</span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
                        <div
                          className="h-full rounded-full transition-all"
                          style={{ width: `${item.value > 0 ? Math.max(3, pct) : 0}%`, backgroundColor: item.fill }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Active Incidents Banner (only when open incidents exist) */}
      {data?.activeIncidents && data.activeIncidents.length > 0 && (
        <Card className="border-destructive/40 bg-destructive/5">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm text-destructive flex items-center gap-2">
              <AlertTriangle className="h-4 w-4" /> Active Incidents ({data.activeIncidents.length})
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-1.5 text-xs">
            {data.activeIncidents.map((inc) => (
              <div key={inc.id} className="flex items-center justify-between gap-2">
                <span className="truncate">{inc.failureReason || 'Health check failure'}</span>
                <span className="text-muted-foreground shrink-0">{formatRelativeTime(inc.startedAt)}</span>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {/* Operational Lists */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-3">
            <div>
              <CardTitle>Recent Gateway Traffic</CardTitle>
              <CardDescription>Latest observed requests</CardDescription>
            </div>
            <Button variant="ghost" size="sm" asChild>
              <Link href="/traffic">Inspect all</Link>
            </Button>
          </CardHeader>
          <CardContent>
            {isLoading ? (
              <div className="space-y-2.5">
                {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-8 w-full" />)}
              </div>
            ) : data?.recentTraffic && data.recentTraffic.length > 0 ? (
              <div className="divide-y divide-border text-xs">
                {data.recentTraffic.map((req) => (
                  <div key={req.id} className="flex items-center justify-between py-2 gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-mono font-semibold text-[11px] w-12 shrink-0">{req.method}</span>
                      <span className="truncate font-mono text-muted-foreground">{req.hostname}{req.path}</span>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <StatusBadge status={req.responseStatus ? String(req.responseStatus) : req.status} />
                      <span className="font-mono text-[11px] text-muted-foreground w-14 text-right">
                        {formatDuration(req.totalDurationMs)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="py-8 text-center text-xs text-muted-foreground">
                No HTTP traffic has reached the gateway yet.
              </p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-3">
            <div>
              <CardTitle>Recent Cloudflare API Calls</CardTitle>
              <CardDescription>{m?.totalApiRequests ?? 0} total logged requests</CardDescription>
            </div>
            <Button variant="ghost" size="sm" asChild>
              <Link href="/logs/cloudflare-api">View logs</Link>
            </Button>
          </CardHeader>
          <CardContent>
            {isLoading ? (
              <div className="space-y-2.5">
                {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-10 w-full" />)}
              </div>
            ) : data?.recentApiLogs && data.recentApiLogs.length > 0 ? (
              <div className="divide-y divide-border text-xs">
                {data.recentApiLogs.map((log) => (
                  <div key={log.id} className="flex items-center justify-between py-2 gap-2">
                    <div className="min-w-0">
                      <p className="truncate font-mono text-[11px]">
                        <span className="font-semibold mr-1.5">{log.method}</span>
                        {log.endpoint}
                      </p>
                      <p className="text-[10px] text-muted-foreground">
                        {log.operation} · {formatRelativeTime(log.createdAt)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <StatusBadge status={log.status} />
                      <span className="font-mono text-[11px] text-muted-foreground">
                        {formatDuration(log.durationMs)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="py-8 text-center text-xs text-muted-foreground">
                Connect Cloudflare to inspect API operations and sync logs.
              </p>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
