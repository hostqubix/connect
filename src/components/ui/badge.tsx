import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const badgeVariants = cva(
  'inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors whitespace-nowrap',
  {
    variants: {
      variant: {
        default: 'border-transparent bg-primary text-primary-foreground',
        secondary: 'border-transparent bg-secondary text-secondary-foreground',
        outline: 'border-border text-foreground',
        success: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-500 dark:text-emerald-400',
        warning: 'border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400',
        destructive: 'border-red-500/30 bg-red-500/10 text-red-600 dark:text-red-400',
        info: 'border-sky-500/30 bg-sky-500/10 text-sky-600 dark:text-sky-400',
      },
    },
    defaultVariants: {
      variant: 'outline',
    },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}

export function StatusBadge({ status }: { status: string | null | undefined }) {
  const s = (status || 'unknown').toLowerCase();
  const variant =
    ['healthy', 'active', 'running', 'up', 'completed', 'success', 'pass', 'connected', 'synced', 'verified'].includes(s)
      ? 'success'
      : ['degraded', 'starting', 'pending', 'warn', 'warning', 'partial', 'rate_limited', 'acknowledged'].includes(s)
        ? 'warning'
        : ['down', 'failed', 'error', 'crashed', 'timeout', 'fail', 'expired', 'revoked', 'open', 'interrupted', 'rejected'].includes(s)
          ? 'destructive'
          : 'outline';
  return <Badge variant={variant}>{s.replace(/_/g, ' ')}</Badge>;
}
