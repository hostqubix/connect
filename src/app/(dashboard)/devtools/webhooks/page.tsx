'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Plus, Trash2, Webhook } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '@/lib/api-client';
import { formatRelativeTime } from '@/lib/utils';
import { EmptyState, PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Label } from '@/components/ui/input';
import { StatusBadge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

export default function WebhooksPage() {
  const qc = useQueryClient();
  const [name, setName] = useState('Stripe Test Hook');
  const [forwardUrl, setForwardUrl] = useState('');
  const [signatureProvider, setSignatureProvider] = useState<'none' | 'hmac-sha256' | 'stripe' | 'github'>('none');

  const { data, isLoading } = useQuery({
    queryKey: ['devtools-webhooks'],
    queryFn: () =>
      apiFetch<{
        webhooks: Array<{ id: string; slug: string; name: string; signatureProvider: string | null; responseStatus: number }>;
        webhookEvents: Array<{
          id: string;
          endpointId: string;
          method: string;
          sizeBytes: number;
          signatureValid: boolean | null;
          forwardedStatus: string | null;
          sanitizedBody: string | null;
          receivedAt: string;
        }>;
      }>('/api/devtools'),
    refetchInterval: 4000,
  });

  const createMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ slug: string; path: string }>('/api/devtools', {
        method: 'POST',
        body: JSON.stringify({
          action: 'create_webhook',
          name,
          signatureProvider,
          forwardTargetUrl: forwardUrl || undefined,
        }),
      }),
    onSuccess: (res) => {
      toast.success(`Webhook receiver created at ${res.path}`);
      setForwardUrl('');
      void qc.invalidateQueries({ queryKey: ['devtools-webhooks'] });
    },
    onError: (err) => toast.error((err as Error).message),
  });

  const deleteMutation = useMutation({
    mutationFn: (webhookId: string) =>
      apiFetch('/api/devtools', { method: 'DELETE', body: JSON.stringify({ webhookId }) }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['devtools-webhooks'] }),
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Webhook Testing"
        description="Receive, inspect, verify signatures, and optionally forward webhooks through hostqubix-gateway (default port 9080)."
      />

      <Card>
        <CardHeader>
          <CardTitle>Create Webhook Endpoint</CardTitle>
          <CardDescription>Gateway serves webhook endpoints at http://127.0.0.1:9080/__hqx_webhook/&lt;slug&gt;</CardDescription>
        </CardHeader>
        <CardContent className="grid grid-cols-1 gap-3 sm:grid-cols-4 items-end">
          <div className="space-y-1">
            <Label>Name</Label>
            <Input value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label>Signature Mode</Label>
            <Select value={signatureProvider} onValueChange={(v) => setSignatureProvider(v as 'none' | 'hmac-sha256' | 'stripe' | 'github')}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">None</SelectItem>
                <SelectItem value="hmac-sha256">HMAC-SHA256</SelectItem>
                <SelectItem value="stripe">Stripe</SelectItem>
                <SelectItem value="github">GitHub</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label>Local Forward URL (Optional)</Label>
            <Input value={forwardUrl} onChange={(e) => setForwardUrl(e.target.value)} placeholder="http://127.0.0.1:3000/webhook" className="font-mono text-xs" />
          </div>
          <Button loading={createMutation.isPending} loadingText="Creating…" onClick={() => createMutation.mutate()} disabled={!name}>
            <Plus className="h-4 w-4" /> Create Receiver
          </Button>
        </CardContent>
      </Card>

      {isLoading ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
      ) : data?.webhooks && data.webhooks.length > 0 ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {data.webhooks.map((w) => {
            const url = `http://127.0.0.1:9080/__hqx_webhook/${w.slug}`;
            return (
              <Card key={w.id}>
                <CardHeader className="flex flex-row items-center justify-between pb-2">
                  <div>
                    <CardTitle className="text-sm">{w.name}</CardTitle>
                    <CardDescription className="font-mono text-[11px]">{url}</CardDescription>
                  </div>
                  <div className="flex gap-1">
                    <Button
                      size="icon"
                      variant="ghost"
                      className="h-7 w-7"
                      onClick={() => {
                        void navigator.clipboard.writeText(url);
                        toast.success('Copied webhook URL');
                      }}
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </Button>
                    <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => deleteMutation.mutate(w.id)}>
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </CardHeader>
                <CardContent className="text-xs text-muted-foreground">
                  Response HTTP {w.responseStatus} · Signature: {w.signatureProvider || 'none'}
                </CardContent>
              </Card>
            );
          })}
        </div>
      ) : (
        <EmptyState
          icon={<Webhook className="h-5 w-5" />}
          title="No webhook receivers"
          description="Create a local webhook endpoint to capture and inspect incoming webhook payloads."
        />
      )}

      {data?.webhookEvents && data.webhookEvents.length > 0 && (
        <Card>
          <CardHeader><CardTitle>Recent Incoming Events</CardTitle></CardHeader>
          <CardContent className="divide-y divide-border text-xs">
            {data.webhookEvents.map((ev) => (
              <div key={ev.id} className="py-2.5 space-y-1">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 font-mono">
                    <span className="font-semibold">{ev.method}</span>
                    <span className="text-muted-foreground">{ev.sizeBytes} B</span>
                    <StatusBadge status={ev.forwardedStatus || 'skipped'} />
                  </div>
                  <span className="text-muted-foreground">{formatRelativeTime(ev.receivedAt)}</span>
                </div>
                {ev.sanitizedBody && (
                  <pre className="rounded border border-border bg-muted/40 p-2 text-[11px] font-mono overflow-x-auto">
                    {ev.sanitizedBody}
                  </pre>
                )}
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
