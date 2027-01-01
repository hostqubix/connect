'use client';

import React from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  Cloud,
  FolderGit2,
  HeartPulse,
  Network,
  Plus,
  Server,
  Stethoscope,
  Terminal,
  Zap,
} from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
import { formatBytes, formatDuration, formatRelativeTime } from '@/lib/utils';
import { PageHeader, StatCard } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { StatusBadge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';

interface OverviewResponse {
  metrics: {
    totalProjects: number;
    runningProjects: number;
    cloudflareConnections: number;
    cloudflareAccounts: number;
    zones: number;
    totalTunnels: number;
    activeTunnels: number;
    activeConnectors: number;
    quickTunnels: number;
    runningQuickTunnels: number;
    totalMonitors: number;
    healthyMonitors: number;
    downMonitors: number;
    openIncidents: number;
    totalTrafficRequests: number;
    totalApiRequests: number;
    avgTrafficDurationMs: number | null;
    dbSizeBytes: number;
    unreadNotifications: number;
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

export default function DashboardOverviewPage() {
  const { data, isLoading } = useQuery({
    queryKey: ['dashboard-overview'],
    queryFn: () => apiFetch<OverviewResponse>('/api/dashboard/overview'),
    refetchInterval: 10_000,
  });

  const m = data?.metrics;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Overview"
        description="Live status of your local projects, Cloudflare tunnels, health monitors, and HTTP gateway."
        actions={
          <>
            <Button variant="outline" size="sm" asChild>
              <Link href="/quick-tunnels"><Zap className="h-3.5 w-3.5" /> Quick Tunnel</Link>
            </Button>
            <Button variant="outline" size="sm" asChild>
              <Link href="/cloudflare/accounts"><Cloud className="h-3.5 w-3.5" /> Connect Cloudflare</Link>
            </Button>
            <Button size="sm" asChild>
              <Link href="/projects"><Plus className="h-3.5 w-3.5" /> Add Project</Link>
            </Button>
          </>
        }
      />

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard
          label="Local Projects"
          value={m?.totalProjects ?? 0}
          sublabel={`${m?.runningProjects ?? 0} running`}
          icon={<FolderGit2 className="h-4 w-4" />}
          loading={isLoading}
        />
        <StatCard
          label="Cloudflare Tunnels"
          value={m?.totalTunnels ?? 0}
          sublabel={`${m?.activeTunnels ?? 0} healthy · ${m?.activeConnectors ?? 0} connectors`}
          icon={<Network className="h-4 w-4" />}
          loading={isLoading}
        />
        <StatCard
          label="Health Monitors"
          value={m?.totalMonitors ?? 0}
          sublabel={`${m?.healthyMonitors ?? 0} up · ${m?.openIncidents ?? 0} open incidents`}
          icon={<HeartPulse className="h-4 w-4" />}
          loading={isLoading}
        />
        <StatCard
          label="Gateway Traffic"
          value={m?.totalTrafficRequests ?? 0}
          sublabel={
            m?.avgTrafficDurationMs !== null && m?.avgTrafficDurationMs !== undefined
              ? `Avg ${m.avgTrafficDurationMs} ms`
              : 'No gateway traffic yet'
          }
          icon={<Activity className="h-4 w-4" />}
          loading={isLoading}
        />
      </div>

      {/* Infrastructure Strip */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        <Card>
          <CardContent className="flex items-center justify-between p-4">
            <div className="flex items-center gap-3">
              <Terminal className="h-4 w-4 text-muted-foreground" />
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
              <Server className="h-4 w-4 text-muted-foreground" />
              <div>
                <p className="text-xs font-medium">HTTP Gateway</p>
                {isLoading ? (
                  <Skeleton className="mt-1 h-3.5 w-36" />
                ) : (
                  <p className="text-[11px] text-muted-foreground font-mono">
                    {data?.gateway.listenHost}:{data?.gateway.listenPort} · dropped logs: {data?.gateway.droppedLogCount ?? 0}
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
              <p className="text-xs font-medium">Cloudflare Resources & Storage</p>
              {isLoading ? (
                <Skeleton className="mt-1 h-3.5 w-44" />
              ) : (
                <p className="text-[11px] text-muted-foreground">
                  {m?.cloudflareAccounts ?? 0} accounts · {m?.zones ?? 0} domains · DB {formatBytes(m?.dbSizeBytes)}
                </p>
              )}
            </div>
            <Button variant="ghost" size="sm" asChild>
              <Link href="/devtools/diagnostics"><Stethoscope className="h-3.5 w-3.5" /> Doctor</Link>
            </Button>
          </CardContent>
        </Card>
      </div>

      {/* Recent Activity */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-3">
            <div>
              <CardTitle>Recent Gateway Traffic</CardTitle>
              <CardDescription>Gateway-observed HTTP requests</CardDescription>
            </div>
            <Button variant="ghost" size="sm" asChild>
              <Link href="/traffic">Inspect all</Link>
            </Button>
          </CardHeader>
          <CardContent>
            {isLoading ? (
              <div className="space-y-2.5">
                {[0, 1, 2, 3].map((i) => (
                  <Skeleton key={i} className="h-8 w-full" />
                ))}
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
              <CardDescription>{m?.totalApiRequests ?? 0} total logged outbound requests</CardDescription>
            </div>
            <Button variant="ghost" size="sm" asChild>
              <Link href="/logs/cloudflare-api">View logs</Link>
            </Button>
          </CardHeader>
          <CardContent>
            {isLoading ? (
              <div className="space-y-2.5">
                {[0, 1, 2, 3].map((i) => (
                  <Skeleton key={i} className="h-10 w-full" />
                ))}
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
