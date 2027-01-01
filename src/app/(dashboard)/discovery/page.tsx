'use client';

import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Radio, RefreshCw } from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { StatusBadge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';

interface DiscoveredService {
  port: number;
  protocol: string;
  listenAddress: string;
  pid: number | null;
  processName: string | null;
  detectedServiceType: string;
  httpAvailable: boolean;
}

export default function PortDiscoveryPage() {
  const [probe, setProbe] = useState(false);
  const { data, isLoading, isFetching, refetch } = useQuery({
    queryKey: ['discovered-ports', probe],
    queryFn: () =>
      apiFetch<{ services: DiscoveredService[]; count: number; scannedAt: string }>(
        `/api/discovery/ports?probe=${probe}`,
      ),
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Local Port Discovery"
        description="Read-only OS detection of listening TCP services on this machine."
        actions={
          <>
            <label className="flex items-center gap-1.5 text-xs text-muted-foreground mr-2">
              <input type="checkbox" checked={probe} onChange={(e) => setProbe(e.target.checked)} />
              Probe HTTP
            </label>
            <Button size="sm" variant="outline" loading={isFetching} loadingText="Scanning…" onClick={() => refetch()}>
              <RefreshCw className="h-3.5 w-3.5" /> Scan Ports
            </Button>
          </>
        }
      />

      <Card>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="border-b border-border bg-muted/40 text-left text-muted-foreground">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Port</th>
                  <th className="px-4 py-2.5 font-medium">Address</th>
                  <th className="px-4 py-2.5 font-medium">Process</th>
                  <th className="px-4 py-2.5 font-medium">PID</th>
                  <th className="px-4 py-2.5 font-medium">Type</th>
                  <th className="px-4 py-2.5 font-medium">HTTP</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border font-mono">
                {isLoading &&
                  [0, 1, 2, 3, 4].map((i) => (
                    <tr key={i}>
                      <td className="px-4 py-2.5"><Skeleton className="h-4 w-12" /></td>
                      <td className="px-4 py-2.5"><Skeleton className="h-4 w-24" /></td>
                      <td className="px-4 py-2.5"><Skeleton className="h-4 w-20" /></td>
                      <td className="px-4 py-2.5"><Skeleton className="h-4 w-14" /></td>
                      <td className="px-4 py-2.5"><Skeleton className="h-4 w-16" /></td>
                      <td className="px-4 py-2.5"><Skeleton className="h-4 w-12" /></td>
                    </tr>
                  ))}
                {!isLoading && data?.services.map((s) => (
                  <tr key={`${s.listenAddress}:${s.port}`} className="hover:bg-accent/40">
                    <td className="px-4 py-2 font-semibold">{s.port}</td>
                    <td className="px-4 py-2 text-muted-foreground">{s.listenAddress}</td>
                    <td className="px-4 py-2">{s.processName || '—'}</td>
                    <td className="px-4 py-2 text-muted-foreground">{s.pid || '—'}</td>
                    <td className="px-4 py-2 font-sans">{s.detectedServiceType}</td>
                    <td className="px-4 py-2 font-sans">
                      {probe ? <StatusBadge status={s.httpAvailable ? 'up' : 'inactive'} /> : '—'}
                    </td>
                  </tr>
                ))}
                {!isLoading && (!data || data.services.length === 0) && (
                  <tr>
                    <td colSpan={6} className="px-4 py-10 text-center text-muted-foreground font-sans">
                      <Radio className="h-4 w-4 mx-auto mb-1 opacity-60" />
                      No listening services discovered.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
