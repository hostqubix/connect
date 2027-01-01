'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ExternalLink,
  Network,
  Play,
  Plus,
  RefreshCw,
  RotateCw,
  Square,
  Terminal,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '@/lib/api-client';
import { EmptyState, PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Label } from '@/components/ui/input';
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

interface TunnelItem {
  id: string;
  accountId: string;
  remoteTunnelId: string;
  name: string;
  status: string;
  configSrc: string;
  hostnames: Array<{
    id: string;
    zoneId: string | null;
    hostname: string;
    serviceUrl: string;
    managedDnsRecordId: string | null;
  }>;
  localConnector: {
    id: string;
    connectorKey: string;
    status: string;
    pid: number | null;
    version: string | null;
    lastError: string | null;
    logTail?: string | null;
  } | null;
}

interface CfResources {
  accounts: Array<{ id: string; name: string }>;
  zones: Array<{ id: string; name: string; accountId: string | null }>;
}

export default function TunnelsPage() {
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const [accountId, setAccountId] = useState('');
  const [zoneId, setZoneId] = useState('');
  const [subdomain, setSubdomain] = useState('');
  const [serviceUrl, setServiceUrl] = useState('http://127.0.0.1:3000');
  const [createDnsRecord, setCreateDnsRecord] = useState(true);
  const [autoStartConnector, setAutoStartConnector] = useState(true);
  const [retryingHostId, setRetryingHostId] = useState<string | null>(null);
  const [busyConnector, setBusyConnector] = useState<{ id: string; action: string } | null>(null);
  const [logTarget, setLogTarget] = useState<TunnelItem | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<TunnelItem | null>(null);
  const [deleteManagedDns, setDeleteManagedDns] = useState(false);
  const [lastWarning, setLastWarning] = useState<string | null>(null);

  const { data: tunnelData, isLoading: tunnelsLoading } = useQuery({
    queryKey: ['cf-tunnels'],
    queryFn: () => apiFetch<{ tunnels: TunnelItem[] }>('/api/cloudflare/tunnels'),
    refetchInterval: 8_000,
  });

  const { data: resData, isLoading: resourcesLoading } = useQuery({
    queryKey: ['cf-resources'],
    queryFn: () => apiFetch<CfResources>('/api/cloudflare/resources'),
  });

  const activeAccountId = accountId || resData?.accounts[0]?.id || '';
  const scopedZones = (resData?.zones || []).filter(
    (z) => !z.accountId || !activeAccountId || z.accountId === activeAccountId,
  );
  const activeZoneId = scopedZones.some((z) => z.id === zoneId)
    ? zoneId
    : scopedZones[0]?.id || '';
  const selectedZone = scopedZones.find((z) => z.id === activeZoneId);

  const createTunnel = useMutation({
    mutationFn: () => {
      setLastWarning(null);
      const fullHostname =
        subdomain && selectedZone
          ? `${subdomain}.${selectedZone.name}`
          : undefined;
      return apiFetch<{
        partial?: boolean;
        dnsCreated?: boolean;
        connectorStarted?: boolean;
        connectorError?: string | null;
        warnings?: string[];
      }>('/api/cloudflare/tunnels', {
        method: 'POST',
        body: JSON.stringify({
          accountId: activeAccountId,
          name,
          hostname: fullHostname,
          zoneId: fullHostname ? activeZoneId : undefined,
          serviceUrl: fullHostname ? serviceUrl : undefined,
          createDnsRecord,
          registerLocalConnector: true,
          autoStartConnector,
        }),
      });
    },
    onSuccess: (res) => {
      if (res.partial && res.warnings && res.warnings.length > 0) {
        setLastWarning(res.warnings.join(' '));
        toast.warning('Tunnel created with warnings — check details above.');
      } else if (res.connectorStarted) {
        toast.success('Cloudflare Tunnel created and local connector started.');
      } else {
        toast.success('Cloudflare Tunnel created.');
      }
      setName('');
      setSubdomain('');
      void qc.invalidateQueries({ queryKey: ['cf-tunnels'] });
      void qc.invalidateQueries({ queryKey: ['cf-resources'] });
      void qc.invalidateQueries({ queryKey: ['cloudflared-info'] });
    },
    onError: (err) => {
      setLastWarning((err as Error).message);
      toast.error((err as Error).message);
    },
  });

  const connectorAction = useMutation({
    mutationFn: (payload: {
      action: 'start_connector' | 'stop_connector' | 'restart_connector';
      connectorServiceId: string;
    }) => {
      setBusyConnector({ id: payload.connectorServiceId, action: payload.action });
      return apiFetch('/api/infrastructure/cloudflared', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    onSuccess: (_res, vars) => {
      toast.success(
        vars.action === 'start_connector'
          ? 'Local connector started.'
          : vars.action === 'stop_connector'
            ? 'Local connector stopped.'
            : 'Local connector restarted.',
      );
      void qc.invalidateQueries({ queryKey: ['cf-tunnels'] });
      void qc.invalidateQueries({ queryKey: ['cloudflared-info'] });
    },
    onError: (err) => toast.error((err as Error).message),
    onSettled: () => setBusyConnector(null),
  });

  const retryDns = useMutation({
    mutationFn: (payload: { hostId: string; tunnelId: string; hostname: string; zoneId: string }) => {
      setRetryingHostId(payload.hostId);
      return apiFetch('/api/cloudflare/tunnels', {
        method: 'POST',
        body: JSON.stringify({
          action: 'retry_dns',
          tunnelId: payload.tunnelId,
          hostname: payload.hostname,
          zoneId: payload.zoneId,
        }),
      });
    },
    onSuccess: () => {
      setLastWarning(null);
      toast.success('DNS CNAME record verified/created.');
      void qc.invalidateQueries({ queryKey: ['cf-tunnels'] });
    },
    onError: (err) => {
      setLastWarning((err as Error).message);
      toast.error((err as Error).message);
    },
    onSettled: () => setRetryingHostId(null),
  });

  const deleteTunnel = useMutation({
    mutationFn: (payload: { tunnelId: string; deleteManagedDns: boolean }) =>
      apiFetch<{ deleted: boolean; warnings?: string[] }>('/api/cloudflare/tunnels', {
        method: 'DELETE',
        body: JSON.stringify(payload),
      }),
    onSuccess: (res) => {
      if (res.warnings && res.warnings.length > 0) {
        toast.warning(`Tunnel deleted with DNS warnings: ${res.warnings[0]}`);
      } else {
        toast.success('Tunnel deleted remotely and local connector stopped.');
      }
      setDeleteTarget(null);
      setDeleteManagedDns(false);
      void qc.invalidateQueries({ queryKey: ['cf-tunnels'] });
      void qc.invalidateQueries({ queryKey: ['cf-resources'] });
      void qc.invalidateQueries({ queryKey: ['cloudflared-info'] });
    },
    onError: (err) => toast.error((err as Error).message),
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Cloudflare Tunnels"
        description="Remotely managed tunnels with automatic local connector startup, live status, and safe partial-failure recovery."
      />

      {lastWarning && (
        <Card className="border-amber-500/40 bg-amber-500/5">
          <CardContent className="p-4 text-xs text-amber-600 dark:text-amber-400 flex items-start gap-2.5">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-medium">Actionable Cloudflare Notice</p>
              <p>{lastWarning}</p>
            </div>
          </CardContent>
        </Card>
      )}

      {resourcesLoading ? (
        <Card>
          <CardHeader>
            <Skeleton className="h-5 w-36" />
            <Skeleton className="h-3.5 w-80 mt-1" />
          </CardHeader>
          <CardContent className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
          </CardContent>
        </Card>
      ) : (
        resData && resData.accounts.length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle>Create Tunnel</CardTitle>
              <CardDescription>
                Creates the tunnel, optional public hostname ingress, managed CNAME record, and starts the local connector automatically.
              </CardDescription>
            </CardHeader>
            <CardContent className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="space-y-1">
                <Label>Account (Auto-discovered)</Label>
                <Select value={activeAccountId} onValueChange={setAccountId}>
                  <SelectTrigger>
                    <SelectValue placeholder="Select account" />
                  </SelectTrigger>
                  <SelectContent>
                    {resData.accounts.map((a) => (
                      <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label>Tunnel Name</Label>
                <Input placeholder="my-local-dev" value={name} onChange={(e) => setName(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Subdomain (Optional)</Label>
                <Input placeholder="app" value={subdomain} onChange={(e) => setSubdomain(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Domain (Account-scoped)</Label>
                <Select value={activeZoneId} onValueChange={setZoneId}>
                  <SelectTrigger>
                    <SelectValue placeholder="Select domain" />
                  </SelectTrigger>
                  <SelectContent>
                    {scopedZones.map((z) => (
                      <SelectItem key={z.id} value={z.id}>{z.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1 sm:col-span-2">
                <Label>Local Origin Service URL</Label>
                <Input value={serviceUrl} onChange={(e) => setServiceUrl(e.target.value)} className="font-mono" />
              </div>
              <div className="flex flex-wrap items-end gap-4 sm:col-span-2">
                <label className="flex items-center gap-2 text-xs pb-2">
                  <input
                    type="checkbox"
                    checked={createDnsRecord}
                    onChange={(e) => setCreateDnsRecord(e.target.checked)}
                  />
                  Create proxied DNS CNAME
                </label>
                <label className="flex items-center gap-2 text-xs pb-2">
                  <input
                    type="checkbox"
                    checked={autoStartConnector}
                    onChange={(e) => setAutoStartConnector(e.target.checked)}
                  />
                  Start connector automatically
                </label>
                <Button
                  loading={createTunnel.isPending}
                  loadingText="Creating tunnel…"
                  onClick={() => createTunnel.mutate()}
                  disabled={!name || !activeAccountId}
                >
                  <Plus className="h-4 w-4" /> Create Tunnel
                </Button>
              </div>
            </CardContent>
          </Card>
        )
      )}

      {tunnelsLoading ? (
        <div className="grid grid-cols-1 gap-4">
          {[0, 1].map((i) => (
            <Card key={i}>
              <CardHeader className="pb-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-2 flex-1">
                    <Skeleton className="h-5 w-44" />
                    <Skeleton className="h-3.5 w-96 max-w-full" />
                  </div>
                  <div className="flex gap-2">
                    <Skeleton className="h-8 w-20" />
                    <Skeleton className="h-8 w-20" />
                    <Skeleton className="h-8 w-8" />
                  </div>
                </div>
              </CardHeader>
              <CardContent>
                <Skeleton className="h-9 w-full" />
              </CardContent>
            </Card>
          ))}
        </div>
      ) : tunnelData?.tunnels && tunnelData.tunnels.length > 0 ? (
        <div className="grid grid-cols-1 gap-4">
          {tunnelData.tunnels.map((t) => {
            const conn = t.localConnector;
            const connRunning = conn?.status === 'running';
            const isConnBusy = Boolean(conn && busyConnector?.id === conn.id);

            return (
              <Card key={t.id}>
                <CardHeader className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pb-3">
                  <div className="min-w-0 space-y-1">
                    <CardTitle className="flex flex-wrap items-center gap-2">
                      <Link href={`/cloudflare/tunnels/${t.id}`} className="hover:text-primary hover:underline">
                        {t.name}
                      </Link>
                      <StatusBadge status={t.status} />
                      <span className="text-[11px] font-normal text-muted-foreground">connector:</span>
                      <StatusBadge status={conn?.status || 'unregistered'} />
                    </CardTitle>
                    <CardDescription className="font-mono text-[11px] break-all">
                      {t.remoteTunnelId} · config: {t.configSrc}
                      {conn?.pid ? ` · PID ${conn.pid}` : ''}
                      {conn?.version ? ` · v${conn.version}` : ''}
                    </CardDescription>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {conn && (
                      <>
                        {connRunning ? (
                          <>
                            <Button
                              size="sm"
                              variant="outline"
                              loading={isConnBusy && busyConnector?.action === 'restart_connector'}
                              loadingText="Restarting…"
                              onClick={() =>
                                connectorAction.mutate({
                                  action: 'restart_connector',
                                  connectorServiceId: conn.id,
                                })
                              }
                            >
                              <RotateCw className="h-3.5 w-3.5" /> Restart
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              loading={isConnBusy && busyConnector?.action === 'stop_connector'}
                              loadingText="Stopping…"
                              onClick={() =>
                                connectorAction.mutate({
                                  action: 'stop_connector',
                                  connectorServiceId: conn.id,
                                })
                              }
                            >
                              <Square className="h-3.5 w-3.5" /> Stop
                            </Button>
                          </>
                        ) : (
                          <Button
                            size="sm"
                            loading={isConnBusy && busyConnector?.action === 'start_connector'}
                            loadingText="Starting…"
                            onClick={() =>
                              connectorAction.mutate({
                                action: 'start_connector',
                                connectorServiceId: conn.id,
                              })
                            }
                          >
                            <Play className="h-3.5 w-3.5" /> Start Connector
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setLogTarget(t)}
                          title="View connector logs"
                        >
                          <Terminal className="h-3.5 w-3.5" /> Logs
                        </Button>
                      </>
                    )}
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => {
                        setDeleteTarget(t);
                        setDeleteManagedDns(false);
                      }}
                      aria-label={`Delete tunnel ${t.name}`}
                    >
                      <Trash2 className="h-4 w-4 text-muted-foreground hover:text-destructive" />
                    </Button>
                  </div>
                </CardHeader>

                <CardContent className="space-y-3">
                  {conn && !connRunning && t.hostnames.length > 0 && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-xs text-amber-600 dark:text-amber-400">
                      <span className="flex items-start gap-2">
                        <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                        <span>
                          Local connector is <strong>{conn.status}</strong>. Public hostnames will return Cloudflare <strong>Error 1033</strong> until the connector is running.
                          {conn.lastError ? ` Last error: ${conn.lastError}` : ''}
                        </span>
                      </span>
                    </div>
                  )}

                  {t.hostnames.length > 0 ? (
                    <div className="space-y-1.5 text-xs font-mono">
                      {t.hostnames.map((h) => (
                        <div key={h.id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-border px-3 py-1.5">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <a
                              href={`https://${h.hostname}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-primary hover:underline truncate"
                            >
                              https://{h.hostname}
                              <ExternalLink className="h-3 w-3 shrink-0" />
                            </a>
                            <span className="text-muted-foreground ml-1">→ {h.serviceUrl}</span>
                          </div>
                          <div className="flex items-center gap-2 font-sans">
                            {h.managedDnsRecordId ? (
                              <StatusBadge status="synced" />
                            ) : h.zoneId ? (
                              <Button
                                size="sm"
                                variant="outline"
                                loading={retryingHostId === h.id}
                                loadingText="Retrying DNS…"
                                onClick={() =>
                                  retryDns.mutate({
                                    hostId: h.id,
                                    tunnelId: t.id,
                                    hostname: h.hostname,
                                    zoneId: h.zoneId!,
                                  })
                                }
                              >
                                <RefreshCw className="h-3 w-3" /> Retry DNS Record
                              </Button>
                            ) : (
                              <StatusBadge status="warning" />
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-muted-foreground">No public hostnames configured yet.</p>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      ) : (
        <EmptyState
          icon={<Network className="h-5 w-5" />}
          title="No Cloudflare tunnels found"
          description="Connect your Cloudflare account to discover existing tunnels or create a new remotely managed tunnel."
        />
      )}

      {/* Connector Logs Dialog */}
      <Dialog open={Boolean(logTarget)} onOpenChange={(open) => !open && setLogTarget(null)}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Connector Logs — {logTarget?.name}</DialogTitle>
            <DialogDescription className="font-mono text-[11px]">
              {logTarget?.localConnector?.connectorKey}
              {logTarget?.localConnector?.pid ? ` · PID ${logTarget.localConnector.pid}` : ''}
            </DialogDescription>
          </DialogHeader>
          <pre className="max-h-96 overflow-auto rounded-md border border-border bg-muted/40 p-3 font-mono text-[11px] whitespace-pre-wrap break-all">
            {logTarget?.localConnector?.logTail || 'No connector log output recorded yet.'}
          </pre>
          <DialogFooter>
            <Button variant="outline" onClick={() => setLogTarget(null)}>Close</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Tunnel Confirmation AlertDialog */}
      <AlertDialog open={Boolean(deleteTarget)} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete tunnel &ldquo;{deleteTarget?.name}&rdquo;?</AlertDialogTitle>
            <AlertDialogDescription>
              This stops any local managed connector and deletes the remote Cloudflare tunnel. Unrelated DNS records are never modified.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <label className="flex items-center gap-2 text-xs text-muted-foreground py-1">
            <input
              type="checkbox"
              checked={deleteManagedDns}
              onChange={(e) => setDeleteManagedDns(e.target.checked)}
            />
            Also delete Connect-managed DNS CNAME record(s) bound to this tunnel
          </label>
          <AlertDialogFooter>
            <Button variant="outline" onClick={() => setDeleteTarget(null)}>Cancel</Button>
            <Button
              variant="destructive"
              loading={deleteTunnel.isPending}
              loadingText="Deleting…"
              onClick={() =>
                deleteTarget &&
                deleteTunnel.mutate({ tunnelId: deleteTarget.id, deleteManagedDns })
              }
            >
              Delete Tunnel
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
