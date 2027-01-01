'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Save, Send } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '@/lib/api-client';
import { formatBytes, formatDuration } from '@/lib/utils';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Label, Textarea } from '@/components/ui/input';
import { StatusBadge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

interface ApiTestResponse {
  status: number;
  statusText: string;
  durationMs: number;
  sizeBytes: number;
  headers: Record<string, string | string[]>;
  body: string;
  truncated: boolean;
}

export default function ApiClientPage() {
  const qc = useQueryClient();
  const [method, setMethod] = useState('GET');
  const [url, setUrl] = useState('http://127.0.0.1:3080/api/health');
  const [headersRaw, setHeadersRaw] = useState('{\n  "Accept": "application/json"\n}');
  const [body, setBody] = useState('');
  const [allowExternal, setAllowExternal] = useState(false);
  const [response, setResponse] = useState<ApiTestResponse | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ['devtools-all'],
    queryFn: () =>
      apiFetch<{ savedRequests: Array<{ id: string; name: string; method: string; url: string }> }>('/api/devtools'),
  });

  const sendMutation = useMutation({
    mutationFn: () => {
      let parsedHeaders: Record<string, string> = {};
      try {
        parsedHeaders = JSON.parse(headersRaw || '{}') as Record<string, string>;
      } catch {
        throw new Error('Headers must be valid JSON.');
      }
      return apiFetch<ApiTestResponse>('/api/devtools', {
        method: 'POST',
        body: JSON.stringify({
          action: 'send_api_request',
          method,
          url,
          headers: parsedHeaders,
          body: body || undefined,
          allowExternal,
        }),
      });
    },
    onSuccess: (res) => setResponse(res),
    onError: (err) => toast.error((err as Error).message),
  });

  const saveMutation = useMutation({
    mutationFn: () =>
      apiFetch('/api/devtools', {
        method: 'POST',
        body: JSON.stringify({
          action: 'save_request',
          name: `${method} ${new URL(url).pathname}`,
          method,
          url,
          bodyContent: body || undefined,
        }),
      }),
    onSuccess: () => {
      toast.success('Request saved.');
      void qc.invalidateQueries({ queryKey: ['devtools-all'] });
    },
    onError: (err) => toast.error((err as Error).message),
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="API Testing Client"
        description="Test local development endpoints with SSRF guards and explicit opt-in for external URLs."
      />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-4">
        <Card className="lg:col-span-1">
          <CardHeader><CardTitle>Saved Requests</CardTitle></CardHeader>
          <CardContent className="space-y-1.5 text-xs">
            {isLoading ? (
              <div className="space-y-2">
                <Skeleton className="h-8 w-full" />
                <Skeleton className="h-8 w-full" />
                <Skeleton className="h-8 w-full" />
              </div>
            ) : data?.savedRequests && data.savedRequests.length > 0 ? (
              data.savedRequests.map((sr) => (
                <button
                  key={sr.id}
                  onClick={() => {
                    setMethod(sr.method);
                    setUrl(sr.url);
                  }}
                  className="w-full text-left rounded border border-border px-2.5 py-2 hover:bg-accent font-mono truncate"
                >
                  <span className="font-semibold mr-1.5">{sr.method}</span>
                  {sr.name}
                </button>
              ))
            ) : (
              <p className="text-muted-foreground">No saved requests yet.</p>
            )}
          </CardContent>
        </Card>

        <Card className="lg:col-span-3">
          <CardContent className="pt-5 space-y-4">
            <div className="flex gap-2">
              <div className="w-28 shrink-0">
                <Select value={method} onValueChange={setMethod}>
                  <SelectTrigger className="font-mono font-semibold">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].map((m) => (
                      <SelectItem key={m} value={m} className="font-mono">{m}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <Input value={url} onChange={(e) => setUrl(e.target.value)} className="font-mono text-xs flex-1" />
              <Button loading={sendMutation.isPending} loadingText="Sending…" onClick={() => sendMutation.mutate()}>
                <Send className="h-3.5 w-3.5" /> Send
              </Button>
              <Button variant="outline" size="icon" loading={saveMutation.isPending} onClick={() => saveMutation.mutate()} title="Save request">
                <Save className="h-3.5 w-3.5" />
              </Button>
            </div>
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <input type="checkbox" checked={allowExternal} onChange={(e) => setAllowExternal(e.target.checked)} />
              Explicitly authorize external non-local destination
            </label>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label>Headers (JSON)</Label>
                <Textarea value={headersRaw} onChange={(e) => setHeadersRaw(e.target.value)} className="font-mono text-xs" />
              </div>
              <div className="space-y-1">
                <Label>Body</Label>
                <Textarea value={body} onChange={(e) => setBody(e.target.value)} className="font-mono text-xs" placeholder='{"hello":"world"}' />
              </div>
            </div>

            {response && (
              <div className="border-t border-border pt-4 space-y-3">
                <div className="flex items-center gap-3 text-xs">
                  <StatusBadge status={String(response.status)} />
                  <span className="font-mono">{response.statusText}</span>
                  <span className="text-muted-foreground font-mono">{formatDuration(response.durationMs)}</span>
                  <span className="text-muted-foreground font-mono">{formatBytes(response.sizeBytes)}</span>
                </div>
                <pre className="rounded-md border border-border bg-muted/40 p-3 text-[11px] font-mono overflow-x-auto max-h-80 whitespace-pre-wrap break-all">
                  {response.body}
                </pre>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
