import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { ConnectLogo } from '@/components/shared/connect-logo';
import { Button } from '@/components/ui/button';

export default function NotFound() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-background p-6">
      <div className="w-full max-w-md rounded-xl border border-border bg-card p-8 text-center shadow-sm">
        <div className="mb-5 flex justify-center">
          <ConnectLogo size={40} showText subtitle="Local Dev & Tunnels" />
        </div>
        <p className="font-mono text-xs font-medium text-primary">404</p>
        <h1 className="mt-1 text-xl font-semibold tracking-tight text-foreground">Page not found</h1>
        <p className="mt-2 text-xs text-muted-foreground">
          The route you requested does not exist or may have been moved.
        </p>
        <div className="mt-6 flex justify-center">
          <Button asChild size="sm">
            <Link href="/">
              <ArrowLeft className="h-3.5 w-3.5" /> Back to Overview
            </Link>
          </Button>
        </div>
      </div>
    </main>
  );
}
