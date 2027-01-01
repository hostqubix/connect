'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Stethoscope } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '@/lib/api-client';
import { formatDuration, formatRelativeTime } from '@/lib/utils';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { StatusBadge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';

interface DiagItem {
  id: string;
  checkType: string;
  target: string | null;
  status: string;
  durationMs: number | null;
  summary: string;
  remediation: string | null;
  createdAt: string;
}

export default function DiagnosticsPage() {
  const qc = useQueryClient();
  const [targetHost, setTargetHost] = useState('');
  const [targetPort, setTargetPort] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['diagnostics'],
    queryFn: () => apiFetch<{ diagnostics: DiagItem[] }>('/api/devtools?section=diagnostics'),
  });

  const runMutation = useMutation({
    mutationFn: () =>
      apiFetch('/api/devtools', {
        method: 'POST',
        body: JSON.stringify({
          action: 'run_diagnostics',
          targetHost: targetHost || undefined,
          targetPort: targetPort ? Number(targetPort) : undefined,
        }),
      }),
    onSuccess: () => {
      toast.success('Diagnostic suite completed.');
      void qc.invalidateQueries({ queryKey: ['diagnostics'] });
    },
    onError: (err) => toast.error((err as Error).message),
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Network Diagnostics"
        description="Run DNS, TLS, TCP, gateway, Cloudflare API, cloudflared, and PM2 checks with actionable remediation."
        actions={
          <div className="flex items-center gap-2">
            <Input
              placeholder="Optional host"
              value={targetHost}
              onChange={(e) => setTargetHost(e.target.value)}
              className="h-8 w-36 text-xs"
            />
            <Input
              placeholder="Port"
              value={targetPort}
              onChange={(e) => setTargetPort(e.target.value)}
              className="h-8 w-20 text-xs"
            />
            <Button size="sm" loading={runMutation.isPending} loadingText="Running checks…" onClick={() => runMutation.mutate()}>
              <Stethoscope className="h-3.5 w-3.5" /> Run Diagnostics
            </Button>
          </div>
        }
      />

      <Card>
        <CardContent className="divide-y divide-border p-0 text-xs">
          {isLoading ? (
            <div className="p-4 space-y-2.5">
              {[0, 1, 2, 3].map((i) => (
                <Skeleton key={i} className="h-12 w-full" />
              ))}
            </div>
          ) : data?.diagnostics && data.diagnostics.length > 0 ? (
            data.diagnostics.map((d) => (
              <div key={d.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-4 py-3">
                <div>
                  <p className="font-medium flex items-center gap-2">
                    <StatusBadge status={d.status} />
                    <span className="font-mono uppercase text-[11px]">{d.checkType}</span>
                    {d.target && <span className="text-muted-foreground font-mono text-[11px]">{d.target}</span>}
                  </p>
                  <p className="text-muted-foreground mt-0.5">{d.summary}</p>
                  {d.remediation && (
                    <p className="text-amber-500 mt-0.5 text-[11px]">Tip: {d.remediation}</p>
                  )}
                </div>
                <div className="text-right font-mono text-[11px] text-muted-foreground shrink-0">
                  <div>{formatDuration(d.durationMs)}</div>
                  <div>{formatRelativeTime(d.createdAt)}</div>
                </div>
              </div>
            ))
          ) : (
            <p className="py-10 text-center text-muted-foreground">Click &ldquo;Run Diagnostics&rdquo; to inspect system and network health.</p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
