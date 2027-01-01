'use client';

import React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Archive, CheckCircle2, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '@/lib/api-client';
import { formatBytes, formatRelativeTime } from '@/lib/utils';
import { PageHeader, StatCard } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { StatusBadge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';

interface StorageData {
  overview: {
    dataDir: string;
    dbSizeBytes: number;
    backupsSizeBytes: number;
    logsSizeBytes: number;
    totalSizeBytes: number;
    integrityOk: boolean;
    integrityResult: string;
    tableCounts: Array<{ table: string; rowCount: number }>;
  };
  retentionPolicies: Array<{
    category: string;
    retentionDays: number;
    enabled: boolean;
    lastCleanupAt: string | null;
    lastDeletedCount: number;
  }>;
  backups: Array<{
    id: string;
    name: string;
    sizeBytes: number;
    checksumSha256: string;
    status: string;
    createdAt: string;
  }>;
  encryption: { initialized: boolean; keyId: string | null; source: string };
}

export default function StorageSettingsPage() {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: ['storage-overview'],
    queryFn: () => apiFetch<StorageData>('/api/storage'),
  });

  const backupMutation = useMutation({
    mutationFn: () =>
      apiFetch('/api/storage', {
        method: 'POST',
        body: JSON.stringify({ action: 'create_backup' }),
      }),
    onSuccess: () => {
      toast.success('Consistent SQLite backup created.');
      void qc.invalidateQueries({ queryKey: ['storage-overview'] });
    },
    onError: (err) => toast.error((err as Error).message),
  });

  const cleanupMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ totalDeleted: number }>('/api/storage', {
        method: 'POST',
        body: JSON.stringify({ action: 'run_cleanup' }),
      }),
    onSuccess: (res) => {
      toast.success(`Retention cleanup removed ${res.totalDeleted} expired records.`);
      void qc.invalidateQueries({ queryKey: ['storage-overview'] });
    },
  });

  const verifyMutation = useMutation({
    mutationFn: (backupId: string) =>
      apiFetch<{ ok: boolean }>('/api/storage', {
        method: 'POST',
        body: JSON.stringify({ action: 'verify_backup', backupId }),
      }),
    onSuccess: (res) => {
      toast[res.ok ? 'success' : 'error'](res.ok ? 'Backup SHA-256 verified.' : 'Backup checksum mismatch!');
      void qc.invalidateQueries({ queryKey: ['storage-overview'] });
    },
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Storage, Retention & Backups"
        description="WAL-consistent SQLite backups, SHA-256 verification, database integrity checks, and configurable retention."
        actions={
          <div className="flex gap-2">
            <Button size="sm" variant="outline" loading={cleanupMutation.isPending} loadingText="Cleaning…" onClick={() => cleanupMutation.mutate()}>
              <Trash2 className="h-3.5 w-3.5" /> Run Cleanup
            </Button>
            <Button size="sm" loading={backupMutation.isPending} loadingText="Backing up…" onClick={() => backupMutation.mutate()}>
              <Archive className="h-3.5 w-3.5" /> Create Backup
            </Button>
          </div>
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="SQLite Database" value={formatBytes(data?.overview.dbSizeBytes)} sublabel={data?.overview.integrityOk ? 'Integrity: ok' : 'Check required'} loading={isLoading} />
        <StatCard label="Backups Size" value={formatBytes(data?.overview.backupsSizeBytes)} sublabel={`${data?.backups.length ?? 0} archives`} loading={isLoading} />
        <StatCard label="Logs Directory" value={formatBytes(data?.overview.logsSizeBytes)} loading={isLoading} />
        <StatCard label="Master Key" value={data?.encryption.keyId || '—'} sublabel={`Source: ${data?.encryption.source || '—'}`} loading={isLoading} />
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Backups</CardTitle>
          <CardDescription>Created safely using SQLite backup API (accounts for active WAL state).</CardDescription>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="space-y-2.5">
              <Skeleton className="h-11 w-full" />
              <Skeleton className="h-11 w-full" />
            </div>
          ) : data?.backups && data.backups.length > 0 ? (
            <div className="divide-y divide-border text-xs">
              {data.backups.map((b) => (
                <div key={b.id} className="flex items-center justify-between py-2.5 gap-3">
                  <div>
                    <p className="font-mono font-medium flex items-center gap-2">
                      {b.name} <StatusBadge status={b.status} />
                    </p>
                    <p className="text-[11px] text-muted-foreground font-mono">
                      {formatBytes(b.sizeBytes)} · SHA-256: {b.checksumSha256.slice(0, 16)}… · {formatRelativeTime(b.createdAt)}
                    </p>
                  </div>
                  <Button size="sm" variant="outline" onClick={() => verifyMutation.mutate(b.id)}>
                    <CheckCircle2 className="h-3.5 w-3.5" /> Verify
                  </Button>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground py-4">No backups created yet.</p>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Retention Policies</CardTitle>
          <CardDescription>Optional payloads expire faster than audit and security records.</CardDescription>
        </CardHeader>
        <CardContent className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-xs">
          {isLoading
            ? [0, 1, 2, 3, 4, 5].map((i) => <Skeleton key={i} className="h-9 w-full" />)
            : data?.retentionPolicies.map((pol) => (
                <div key={pol.category} className="flex items-center justify-between rounded border border-border px-3 py-2">
                  <span className="font-mono text-[11px] truncate">{pol.category}</span>
                  <span className="text-muted-foreground shrink-0 ml-2">{pol.retentionDays}d</span>
                </div>
              ))}
        </CardContent>
      </Card>
    </div>
  );
}
