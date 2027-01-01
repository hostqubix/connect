'use client';

import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api-client';
import { formatDuration, formatRelativeTime } from '@/lib/utils';
import { PageHeader, StatCard } from '@/components/shared/page-header';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { StatusBadge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';

interface ApiLogRow {
  id: string;
  operation: string;
  method: string;
  endpoint: string;
  responseStatus: number | null;
  durationMs: number | null;
  status: string;
  attemptCount: number;
  source: string;
  cloudflareRayId: string | null;
  errorMessage: string | null;
  createdAt: string;
}

export default function CloudflareApiLogsPage() {
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ['cf-api-logs', search],
    queryFn: () =>
      apiFetch<{
        logs: ApiLogRow[];
        summary: {
          total: number;
          success: number;
          failed: number;
          rateLimited: number;
          avgDurationMs: number | null;
        };
      }>(`/api/cloudflare/api-logs?q=${encodeURIComponent(search)}`),
    refetchInterval: 8000,
  });

  const { data: detail, isLoading: detailLoading } = useQuery({
    queryKey: ['cf-api-log-detail', selectedId],
    queryFn: () =>
      apiFetch<{
        log: {
          operation?: string;
          cloudflareRayId?: string | null;
          attemptCount?: number;
          errorMessage?: string | null;
          sanitizedResponseBody?: string | null;
        } | null;
        attempts: Array<{
          id: string;
          attemptNumber: number;
          responseStatus: number | null;
          durationMs: number | null;
          retryReason: string | null;
          errorMessage: string | null;
        }>;
      }>(`/api/cloudflare/api-logs?id=${selectedId}`),
    enabled: Boolean(selectedId),
  });

  const s = data?.summary;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Cloudflare API Logs"
        description="Every outbound Cloudflare API request, OAuth exchange, sync, and retry attempt with automatic secret redaction."
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Total Requests" value={s?.total ?? 0} loading={isLoading} />
        <StatCard label="Successful" value={s?.success ?? 0} loading={isLoading} />
        <StatCard label="Failed / Rate-Limited" value={`${s?.failed ?? 0} / ${s?.rateLimited ?? 0}`} loading={isLoading} />
        <StatCard label="Avg Duration" value={s?.avgDurationMs !== null && s?.avgDurationMs !== undefined ? `${s.avgDurationMs} ms` : '—'} loading={isLoading} />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader className="pb-3">
            <Input
              placeholder="Filter by endpoint…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto max-h-[520px]">
              <table className="w-full text-xs">
                <thead className="sticky top-0 border-b border-border bg-muted text-left text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 font-medium">Method</th>
                    <th className="px-3 py-2 font-medium">Endpoint</th>
                    <th className="px-3 py-2 font-medium">Status</th>
                    <th className="px-3 py-2 font-medium">Duration</th>
                    <th className="px-3 py-2 font-medium">When</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border font-mono">
                  {isLoading &&
                    [0, 1, 2, 3, 4].map((i) => (
                      <tr key={i}>
                        <td className="px-3 py-2.5"><Skeleton className="h-4 w-10" /></td>
                        <td className="px-3 py-2.5"><Skeleton className="h-4 w-44" /></td>
                        <td className="px-3 py-2.5"><Skeleton className="h-4 w-14" /></td>
                        <td className="px-3 py-2.5"><Skeleton className="h-4 w-12" /></td>
                        <td className="px-3 py-2.5"><Skeleton className="h-4 w-16" /></td>
                      </tr>
                    ))}
                  {!isLoading && data?.logs.map((row) => (
                    <tr
                      key={row.id}
                      onClick={() => setSelectedId(row.id)}
                      className={`cursor-pointer hover:bg-accent/50 ${selectedId === row.id ? 'bg-accent' : ''}`}
                    >
                      <td className="px-3 py-2 font-semibold">{row.method}</td>
                      <td className="px-3 py-2 truncate max-w-[220px]">{row.endpoint}</td>
                      <td className="px-3 py-2 font-sans"><StatusBadge status={row.status} /></td>
                      <td className="px-3 py-2 text-muted-foreground">{formatDuration(row.durationMs)}</td>
                      <td className="px-3 py-2 text-muted-foreground font-sans">{formatRelativeTime(row.createdAt)}</td>
                    </tr>
                  ))}
                  {!isLoading && (!data || data.logs.length === 0) && (
                    <tr>
                      <td colSpan={5} className="px-4 py-10 text-center text-muted-foreground font-sans">
                        No outbound Cloudflare API requests logged yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader><CardTitle>Attempt Details</CardTitle></CardHeader>
          <CardContent className="space-y-3 text-xs max-h-[520px] overflow-y-auto">
            {detailLoading && selectedId ? (
              <div className="space-y-2.5">
                <Skeleton className="h-16 w-full" />
                <Skeleton className="h-12 w-full" />
                <Skeleton className="h-24 w-full" />
              </div>
            ) : detail?.log ? (
              <>
                <div className="space-y-1 font-mono text-[11px] rounded border border-border p-2.5">
                  <p><span className="text-muted-foreground">Operation:</span> {detail.log.operation}</p>
                  <p><span className="text-muted-foreground">Ray ID:</span> {detail.log.cloudflareRayId || '—'}</p>
                  <p><span className="text-muted-foreground">Attempts:</span> {detail.log.attemptCount}</p>
                  {detail.log.errorMessage && (
                    <p className="text-red-500">{detail.log.errorMessage}</p>
                  )}
                </div>
                {detail.attempts.map((a) => (
                  <div key={a.id} className="rounded border border-border p-2 text-[11px] font-mono">
                    <div className="flex justify-between">
                      <span>Attempt #{a.attemptNumber}</span>
                      <span>HTTP {a.responseStatus ?? 'ERR'} · {formatDuration(a.durationMs)}</span>
                    </div>
                    {a.retryReason && <p className="text-amber-500 mt-0.5">Retry: {a.retryReason}</p>}
                  </div>
                ))}
                <div>
                  <p className="font-medium mb-1">Sanitized Response</p>
                  <pre className="rounded border border-border bg-muted/40 p-2 text-[10px] overflow-x-auto whitespace-pre-wrap break-all">
                    {detail.log.sanitizedResponseBody || '—'}
                  </pre>
                </div>
              </>
            ) : (
              <p className="text-muted-foreground text-center py-8">Select an API log row to view request/response metadata and retry attempts.</p>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
