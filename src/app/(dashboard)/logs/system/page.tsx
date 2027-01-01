'use client';

import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api-client';
import { formatRelativeTime } from '@/lib/utils';
import { PageHeader } from '@/components/shared/page-header';
import { Card, CardContent } from '@/components/ui/card';
import { StatusBadge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';

const CATEGORIES = [
  { key: 'application', label: 'Application' },
  { key: 'audit', label: 'Audit' },
  { key: 'auth', label: 'Authentication' },
  { key: 'security', label: 'Security' },
  { key: 'connector', label: 'Connectors' },
  { key: 'process', label: 'Processes' },
  { key: 'installation', label: 'Installations' },
  { key: 'sync', label: 'Sync Runs' },
  { key: 'system', label: 'System Events' },
];

interface SystemLogRow {
  id?: string;
  outcome?: string;
  status?: string;
  severity?: string;
  level?: string;
  action?: string;
  eventType?: string;
  category?: string;
  scope?: string;
  stream?: string;
  message?: string;
  reason?: string;
  errorSummary?: string;
  email?: string;
  resourceType?: string;
  createdAt?: string;
  startedAt?: string;
}

export default function SystemLogsPage() {
  const [category, setCategory] = useState('audit');
  const { data, isLoading } = useQuery({
    queryKey: ['observability-logs', category],
    queryFn: () => apiFetch<{ logs: SystemLogRow[] }>(`/api/observability?category=${category}`),
    refetchInterval: 8000,
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="System & Audit Logs"
        description="Structured redacted logs across authentication, security, audit, connectors, installations, and sync runs."
      />

      <div className="flex flex-wrap gap-1.5">
        {CATEGORIES.map((c) => (
          <button
            key={c.key}
            onClick={() => setCategory(c.key)}
            className={`rounded-md border px-3 py-1.5 text-xs font-medium transition-colors ${
              category === c.key
                ? 'border-primary bg-primary text-primary-foreground'
                : 'border-border bg-card text-muted-foreground hover:text-foreground'
            }`}
          >
            {c.label}
          </button>
        ))}
      </div>

      <Card>
        <CardContent className="divide-y divide-border p-0 text-xs">
          {isLoading ? (
            <div className="p-4 space-y-2.5">
              {[0, 1, 2, 3, 4].map((i) => (
                <Skeleton key={i} className="h-10 w-full" />
              ))}
            </div>
          ) : data?.logs && data.logs.length > 0 ? (
            data.logs.map((row, idx) => (
              <div key={row.id || idx} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
                <div className="min-w-0">
                  <p className="font-medium flex items-center gap-2">
                    <StatusBadge status={row.outcome || row.status || row.severity || row.level || 'info'} />
                    <span className="font-mono text-[11px]">
                      {row.action || row.eventType || row.category || row.scope || row.stream || category}
                    </span>
                  </p>
                  <p className="text-muted-foreground text-[11px] mt-0.5 truncate">
                    {row.message || row.reason || row.errorSummary || row.email || row.resourceType || JSON.stringify(row).slice(0, 140)}
                  </p>
                </div>
                <span className="text-[11px] text-muted-foreground shrink-0">
                  {formatRelativeTime(row.createdAt || row.startedAt)}
                </span>
              </div>
            ))
          ) : (
            <p className="py-10 text-center text-muted-foreground">No records in this log category yet.</p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
