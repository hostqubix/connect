'use client';

import React from 'react';
import { AlertCircle, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';

export function QueryErrorBanner({
  message,
  onRetry,
  retrying,
}: {
  message: string;
  onRetry?: () => void;
  retrying?: boolean;
}) {
  return (
    <Card className="border-destructive/40 bg-destructive/5">
      <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4 text-xs text-destructive">
        <div className="flex items-start gap-2.5 min-w-0">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <div className="min-w-0">
            <p className="font-medium">Failed to load data</p>
            <p className="text-[11px] opacity-90 break-words">{message}</p>
          </div>
        </div>
        {onRetry && (
          <Button
            size="sm"
            variant="outline"
            loading={retrying}
            loadingText="Retrying…"
            onClick={onRetry}
          >
            <RefreshCw className="h-3.5 w-3.5" /> Retry
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

export function ChartSkeleton({ height = 220 }: { height?: number }) {
  return (
    <div className="w-full space-y-3" style={{ height }}>
      <div className="flex h-full items-end gap-2 pt-4">
        {[40, 68, 52, 85, 62, 74, 48, 90, 58, 70, 44, 80].map((pct, i) => (
          <Skeleton key={i} className="flex-1 rounded-t-sm" style={{ height: `${pct}%` }} />
        ))}
      </div>
    </div>
  );
}

export function TableSkeleton({ rows = 5, cols = 4 }: { rows?: number; cols?: number }) {
  return (
    <div className="space-y-2 p-4">
      {Array.from({ length: rows }).map((_, r) => (
        <div key={r} className="flex items-center gap-3">
          {Array.from({ length: cols }).map((__, c) => (
            <Skeleton key={c} className={c === 1 ? 'h-4 flex-1' : 'h-4 w-16'} />
          ))}
        </div>
      ))}
    </div>
  );
}

export function DetailPanelSkeleton() {
  return (
    <div className="space-y-3">
      <Skeleton className="h-20 w-full" />
      <Skeleton className="h-24 w-full" />
      <Skeleton className="h-24 w-full" />
    </div>
  );
}
