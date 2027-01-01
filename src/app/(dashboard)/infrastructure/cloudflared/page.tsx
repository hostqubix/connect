'use client';

import React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Play, RefreshCw, RotateCw, Square, Terminal } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '@/lib/api-client';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { StatusBadge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';

interface CloudflaredInfo {
  status: {
    installed: boolean;
    executablePath: string | null;
    version: string | null;
    installMethod: string;
    isManaged: boolean;
    arch: string;
    platform: string;
  };
  platform: {
    osName: string;
    arch: string;
    serviceManager: string;
    hasHomebrew: boolean;
    hasWinget: boolean;
    installMethods: string[];
    limitations: string[];
  };
  connectors: Array<{
    id: string;
    connectorKey: string;
    status: string;
    pid: number | null;
    version: string | null;
    lastError: string | null;
    logTail?: string | null;
  }>;
  latest: { version: string; htmlUrl: string } | null;
}

export default function CloudflaredPage() {
  const qc = useQueryClient();
  const [busyConnectorId, setBusyConnectorId] = React.useState<string | null>(null);
  const [busyAction, setBusyAction] = React.useState<string | null>(null);
  const { data, isLoading, isFetching, refetch } = useQuery({
    queryKey: ['cloudflared-info'],
    queryFn: () => apiFetch<CloudflaredInfo>('/api/infrastructure/cloudflared?checkLatest=false'),
    refetchInterval: 8_000,
  });

  const action = useMutation({
    mutationFn: (payload: { action: string; connectorServiceId?: string }) => {
      setBusyAction(payload.action);
      setBusyConnectorId(payload.connectorServiceId ?? null);
      return apiFetch('/api/infrastructure/cloudflared', { method: 'POST', body: JSON.stringify(payload) });
    },
    onSuccess: (_res, vars) => {
      toast.success(
        vars.action === 'restart_connector'
          ? 'Connector restarted.'
          : vars.action === 'start_connector'
            ? 'Connector started.'
            : vars.action === 'stop_connector'
              ? 'Connector stopped.'
              : 'Action completed.',
      );
      void qc.invalidateQueries({ queryKey: ['cloudflared-info'] });
    },
    onError: (err) => toast.error((err as Error).message),
    onSettled: () => {
      setBusyAction(null);
      setBusyConnectorId(null);
    },
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="cloudflared & Connectors"
        description="Detect, install official cloudflared binaries, and supervise isolated local tunnel connectors."
        actions={
          <div className="flex gap-2">
            <Button size="sm" variant="outline" loading={isFetching && !isLoading} loadingText="Checking…" onClick={() => refetch()}>
              <RefreshCw className="h-3.5 w-3.5" /> Re-detect
            </Button>
            <Button
              size="sm"
              loading={action.isPending}
              loadingText="Installing…"
              onClick={() => action.mutate({ action: 'install' })}
            >
              <Download className="h-3.5 w-3.5" /> Install / Update Binary
            </Button>
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Terminal className="h-4 w-4" /> Installation Status
            </CardTitle>
            <CardDescription>Detected executable and version verification.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            {isLoading ? (
              <div className="space-y-2">
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-3/4" />
                <Skeleton className="h-4 w-2/3" />
                <Skeleton className="h-4 w-full" />
              </div>
            ) : (
              <>
                <div className="flex justify-between"><span className="text-muted-foreground">Status</span><StatusBadge status={data?.status.installed ? 'active' : 'warn'} /></div>
                <div className="flex justify-between"><span className="text-muted-foreground">Version</span><span className="font-mono">{data?.status.version || '—'}</span></div>
                <div className="flex justify-between"><span className="text-muted-foreground">Method</span><span className="font-mono">{data?.status.installMethod || '—'}</span></div>
                <div className="flex justify-between gap-4"><span className="text-muted-foreground">Path</span><span className="font-mono text-right break-all">{data?.status.executablePath || '—'}</span></div>
              </>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Platform Capabilities</CardTitle>
            <CardDescription>{isLoading ? 'Detecting platform…' : `${data?.platform.osName} (${data?.platform.arch})`}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            {isLoading ? (
              <div className="space-y-2">
                <Skeleton className="h-4 w-2/3" />
                <Skeleton className="h-4 w-3/4" />
              </div>
            ) : (
              <>
                <div className="flex justify-between"><span className="text-muted-foreground">Service Manager</span><span className="font-mono">{data?.platform.serviceManager || '—'}</span></div>
                <div className="flex justify-between"><span className="text-muted-foreground">Install Methods</span><span className="font-mono">{data?.platform.installMethods.join(', ') || '—'}</span></div>
                {data?.platform.limitations && data.platform.limitations.length > 0 && (
                  <div className="pt-2 border-t border-border space-y-1">
                    {data.platform.limitations.map((l) => (
                      <p key={l} className="text-[11px] text-amber-500">{l}</p>
                    ))}
                  </div>
                )}
              </>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Managed Local Connectors</CardTitle>
          <CardDescription>Connectors run independently using protected 0600 token files.</CardDescription>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="space-y-3">
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
            </div>
          ) : data?.connectors && data.connectors.length > 0 ? (
            <div className="divide-y divide-border text-xs">
              {data.connectors.map((c) => (
                <div key={c.id} className="flex items-center justify-between py-2.5">
                  <div>
                    <p className="font-mono font-medium flex items-center gap-2">
                      {c.connectorKey} <StatusBadge status={c.status} />
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      PID: {c.pid || '—'} · Version: {c.version || '—'} {c.lastError ? `· ${c.lastError}` : ''}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      loading={busyConnectorId === c.id && busyAction === 'restart_connector'}
                      loadingText="Restarting…"
                      onClick={() => action.mutate({ action: 'restart_connector', connectorServiceId: c.id })}
                    >
                      <RotateCw className="h-3 w-3" /> Restart
                    </Button>
                    {c.status === 'running' ? (
                      <Button
                        size="sm"
                        variant="outline"
                        loading={busyConnectorId === c.id && busyAction === 'stop_connector'}
                        loadingText="Stopping…"
                        onClick={() => action.mutate({ action: 'stop_connector', connectorServiceId: c.id })}
                      >
                        <Square className="h-3 w-3" /> Stop
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        loading={busyConnectorId === c.id && busyAction === 'start_connector'}
                        loadingText="Starting…"
                        onClick={() => action.mutate({ action: 'start_connector', connectorServiceId: c.id })}
                      >
                        <Play className="h-3 w-3" /> Start
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground py-4">No managed connectors registered yet. Create a tunnel to register one.</p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
