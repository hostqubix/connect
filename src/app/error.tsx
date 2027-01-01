'use client';

import React, { useEffect } from 'react';
import Link from 'next/link';
import { AlertTriangle, RotateCw } from 'lucide-react';
import { ConnectLogo } from '@/components/shared/connect-logo';
import { Button } from '@/components/ui/button';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('[Connect] unhandled route error:', error);
  }, [error]);

  return (
    <main className="flex min-h-screen items-center justify-center bg-background p-6">
      <div className="w-full max-w-md rounded-xl border border-border bg-card p-8 text-center shadow-sm">
        <div className="mb-5 flex justify-center">
          <ConnectLogo size={40} showText subtitle="Local Dev & Tunnels" />
        </div>
        <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-destructive/10 text-destructive">
          <AlertTriangle className="h-5 w-5" />
        </div>
        <h1 className="text-xl font-semibold tracking-tight text-foreground">Something went wrong</h1>
        <p className="mt-2 text-xs text-muted-foreground break-words">
          {error.message || 'An unexpected application error occurred.'}
        </p>
        {error.digest && (
          <p className="mt-1.5 font-mono text-[11px] text-muted-foreground">Ref: {error.digest}</p>
        )}
        <div className="mt-6 flex items-center justify-center gap-2">
          <Button size="sm" onClick={() => reset()}>
            <RotateCw className="h-3.5 w-3.5" /> Try again
          </Button>
          <Button size="sm" variant="outline" asChild>
            <Link href="/">Overview</Link>
          </Button>
        </div>
      </div>
    </main>
  );
}
