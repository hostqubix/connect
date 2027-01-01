'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, RotateCw, Server, Shield, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '@/lib/api-client';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Label } from '@/components/ui/input';
import { StatusBadge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

interface GatewayData {
  instance: {
    status: string;
    listenHost: string;
    listenPort: number;
    activeConnections: number;
    droppedLogCount: number;
  };
  routes: Array<{
    id: string;
    publicHostname: string;
    pathPattern: string;
    originUrl: string;
    enabled: boolean;
    trafficLoggingEnabled: boolean;
    websocketEnabled: boolean;
  }>;
  policies: Array<{
    id: string;
    name: string;
    mode: string;
    maxRequestBodyBytes: number;
    maxResponseBodyBytes: number;
    anonymizeClientIp: boolean;
    errorOnlyPayloads: boolean;
  }>;
  protectionRules: Array<{
    id: string;
    publicHostname: string;
    protectionType: string;
    enabled: boolean;
    rateLimitPerMinute: number | null;
  }>;
}

export default function GatewayPage() {
  const qc = useQueryClient();
  const [hostname, setHostname] = useState('app.localhost');
  const [pathPattern, setPathPattern] = useState('/');
  const [originUrl, setOriginUrl] = useState('http://127.0.0.1:3000');
  const [policyId, setPolicyId] = useState('policy_default');

  const { data, isLoading } = useQuery({
    queryKey: ['gateway-routes'],
    queryFn: () => apiFetch<GatewayData>('/api/gateway/routes'),
    refetchInterval: 5000,
  });

  const addRoute = useMutation({
    mutationFn: () =>
      apiFetch('/api/gateway/routes', {
        method: 'POST',
        body: JSON.stringify({
          action: 'create_route',
          publicHostname: hostname,
          pathPattern,
          originUrl,
          capturePolicyId: policyId,
        }),
      }),
    onSuccess: () => {
      toast.success('Gateway route created.');
      void qc.invalidateQueries({ queryKey: ['gateway-routes'] });
    },
    onError: (err) => toast.error((err as Error).message),
  });

  const deleteRoute = useMutation({
    mutationFn: (routeId: string) =>
      apiFetch('/api/gateway/routes', { method: 'DELETE', body: JSON.stringify({ routeId }) }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['gateway-routes'] }),
  });

  const updatePolicy = useMutation({
    mutationFn: (payload: { id: string; mode: string }) =>
      apiFetch('/api/gateway/routes', {
        method: 'POST',
        body: JSON.stringify({ action: 'update_policy', ...payload }),
      }),
    onSuccess: () => {
      toast.success('Capture policy updated.');
      void qc.invalidateQueries({ queryKey: ['gateway-routes'] });
    },
  });

  const restartGateway = useMutation({
    mutationFn: () =>
      apiFetch<{ method: string; reachable: boolean }>('/api/gateway/routes', {
        method: 'POST',
        body: JSON.stringify({ action: 'restart_gateway' }),
      }),
    onSuccess: (res) => {
      if (res.reachable) {
        toast.success(`Gateway restarted (${res.method}) and is reachable.`);
      } else {
        toast.warning(`Gateway restart initiated (${res.method}); waiting for listener…`);
      }
      void qc.invalidateQueries({ queryKey: ['gateway-routes'] });
    },
    onError: (err) => toast.error((err as Error).message),
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="HTTP Reverse Proxy Gateway"
        description="Streaming, backpressure-aware proxy supporting HTTP, HTTPS, SSE, and WebSockets. Never acts as an open proxy."
        actions={
          <Button
            size="sm"
            variant="outline"
            loading={restartGateway.isPending}
            loadingText="Restarting gateway…"
            onClick={() => {
              const active = data?.instance.activeConnections ?? 0;
              if (
                active > 0 &&
                !window.confirm(
                  `Restarting the gateway may briefly interrupt ${active} active connection(s). Continue?`,
                )
              ) {
                return;
              }
              restartGateway.mutate();
            }}
          >
            <RotateCw className="h-3.5 w-3.5" /> Restart Gateway
          </Button>
        }
      />

      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-4 p-4 text-xs">
          {isLoading ? (
            <>
              <div className="space-y-2">
                <Skeleton className="h-4 w-36" />
                <Skeleton className="h-3.5 w-56" />
              </div>
              <Skeleton className="h-5 w-16 rounded-full" />
            </>
          ) : (
            <>
              <div className="flex items-center gap-3">
                <Server className="h-4 w-4 text-muted-foreground" />
                <div>
                  <p className="font-medium font-mono">
                    {data?.instance.listenHost}:{data?.instance.listenPort}
                  </p>
                  <p className="text-muted-foreground">
                    Active connections: {data?.instance.activeConnections ?? 0} · Dropped logs: {data?.instance.droppedLogCount ?? 0}
                  </p>
                </div>
              </div>
              <StatusBadge status={data?.instance.status} />
            </>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Add Gateway Route</CardTitle>
          <CardDescription>Routes traffic strictly for the configured hostname and path to a local origin.</CardDescription>
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-3 sm:grid-cols-5 items-end">
          <div className="space-y-1">
            <Label>Hostname</Label>
            <Input value={hostname} onChange={(e) => setHostname(e.target.value)} className="font-mono text-xs" />
          </div>
          <div className="space-y-1">
            <Label>Path Prefix</Label>
            <Input value={pathPattern} onChange={(e) => setPathPattern(e.target.value)} className="font-mono text-xs" />
          </div>
          <div className="space-y-1">
            <Label>Origin URL</Label>
            <Input value={originUrl} onChange={(e) => setOriginUrl(e.target.value)} className="font-mono text-xs" />
          </div>
          <div className="space-y-1">
            <Label>Capture Policy</Label>
            <Select value={policyId} onValueChange={setPolicyId}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(data?.policies || []).map((p) => (
                  <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Button loading={addRoute.isPending} loadingText="Adding…" onClick={() => addRoute.mutate()}>
            <Plus className="h-4 w-4" /> Add Route
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Configured Routes</CardTitle></CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="space-y-2">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : data?.routes && data.routes.length > 0 ? (
            <div className="divide-y divide-border text-xs font-mono">
              {data.routes.map((r) => (
                <div key={r.id} className="flex items-center justify-between py-2.5 gap-3">
                  <div>
                    <span className="font-semibold">{r.publicHostname}{r.pathPattern}</span>
                    <span className="text-muted-foreground mx-2">→</span>
                    <span>{r.originUrl}</span>
                  </div>
                  <div className="flex items-center gap-2 font-sans">
                    <StatusBadge status={r.enabled ? 'active' : 'stopped'} />
                    <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => deleteRoute.mutate(r.id)}>
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground py-4">No gateway routes configured.</p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><Shield className="h-4 w-4" /> Traffic Capture Policies</CardTitle>
          <CardDescription>Default captures metadata & sanitized headers only. Body capture requires explicit opt-in.</CardDescription>
        </CardHeader>
        <CardContent className="divide-y divide-border text-xs">
          {data?.policies.map((p) => (
            <div key={p.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
              <div>
                <p className="font-medium">{p.name}</p>
                <p className="text-[11px] text-muted-foreground">
                  Max body: {Math.round(p.maxRequestBodyBytes / 1024)} KiB req / {Math.round(p.maxResponseBodyBytes / 1024)} KiB resp
                </p>
              </div>
              <div className="w-56">
                <Select value={p.mode} onValueChange={(v) => updatePolicy.mutate({ id: p.id, mode: v })}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="disabled">Disabled</SelectItem>
                    <SelectItem value="metadata_only">Metadata Only</SelectItem>
                    <SelectItem value="metadata_and_headers">Metadata &amp; Sanitized Headers</SelectItem>
                    <SelectItem value="request_body">Request Body</SelectItem>
                    <SelectItem value="response_body">Response Body</SelectItem>
                    <SelectItem value="request_and_response">Request &amp; Response Body</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
