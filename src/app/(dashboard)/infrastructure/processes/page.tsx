'use client';

import React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Cpu, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '@/lib/api-client';
import { formatBytes, formatRelativeTime } from '@/lib/utils';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { StatusBadge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';

interface ProcessesData {
  processes: Array<{
    id: string;
    name: string;
    processType: string;
    supervisor: string;
    pid: number | null;
    status: string;
    restartCount: number;
    memoryBytes: number | null;
    updatedAt: string;
  }>;
  pm2: Array<{
    name: string;
    pid: number | null;
    status: string;
    cpuPercent: number | null;
    memoryBytes: number | null;
    restartCount: number;
  }>;
  jobs: Array<{
    id: string;
    jobType: string;
    status: string;
    progressPercent: number;
    progressMessage: string | null;
    attempts: number;
    maxAttempts: number;
    errorMessage: string | null;
    createdAt: string;
  }>;
}

export default function ProcessesPage() {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: ['infra-processes'],
    queryFn: () => apiFetch<ProcessesData>('/api/infrastructure/processes'),
    refetchInterval: 4000,
  });

  const cancelMutation = useMutation({
    mutationFn: (jobId: string) =>
      apiFetch('/api/infrastructure/processes', {
        method: 'POST',
        body: JSON.stringify({ action: 'cancel_job', jobId }),
      }),
    onSuccess: () => {
      toast.success('Job cancelled.');
      void qc.invalidateQueries({ queryKey: ['infra-processes'] });
    },
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Processes & Background Jobs"
        description="Application-owned processes (unified Node.js runtime supervisor) and SQLite-backed persistent job queue."
      />

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><Cpu className="h-4 w-4" /> Managed Processes</CardTitle>
          <CardDescription>connect-web, connect-worker, and connect-gateway</CardDescription>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="space-y-2.5">
              <Skeleton className="h-11 w-full" />
              <Skeleton className="h-11 w-full" />
              <Skeleton className="h-11 w-full" />
            </div>
          ) : data?.processes && data.processes.length > 0 ? (
            <div className="divide-y divide-border text-xs">
              {data.processes.map((p) => (
                <div key={p.id} className="flex items-center justify-between py-2.5">
                  <div>
                    <p className="font-mono font-medium flex items-center gap-2">
                      {p.name} <StatusBadge status={p.status} />
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      {p.processType} · supervisor: {p.supervisor} · PID: {p.pid || '—'} · updated {formatRelativeTime(p.updatedAt)}
                    </p>
                  </div>
                  <span className="font-mono text-muted-foreground">{formatBytes(p.memoryBytes)}</span>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground py-4">
              Run <code>pnpm start</code> (production) or <code>pnpm dev:worker</code> / <code>pnpm dev:gateway</code> to supervise background processes.
            </p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Background Jobs</CardTitle>
          <CardDescription>Persistent queue with atomic claiming, execution leases, retries, and crash recovery.</CardDescription>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="space-y-2.5">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : data?.jobs && data.jobs.length > 0 ? (
            <div className="divide-y divide-border text-xs">
              {data.jobs.map((j) => (
                <div key={j.id} className="flex items-center justify-between py-2.5 gap-3">
                  <div>
                    <p className="font-mono font-medium flex items-center gap-2">
                      {j.jobType} <StatusBadge status={j.status} />
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      {j.progressMessage || j.errorMessage || `Attempts ${j.attempts}/${j.maxAttempts}`} · {formatRelativeTime(j.createdAt)}
                    </p>
                  </div>
                  {(j.status === 'pending' || j.status === 'running') && (
                    <Button size="sm" variant="ghost" onClick={() => cancelMutation.mutate(j.id)}>
                      <XCircle className="h-3.5 w-3.5" /> Cancel
                    </Button>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground py-4">No background jobs queued yet.</p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
