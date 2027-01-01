import React from 'react';
import { cn } from '@/lib/utils';

export function ConnectLogo({
  size = 28,
  showText = false,
  subtitle,
  className,
}: {
  size?: number;
  showText?: boolean;
  subtitle?: string;
  className?: string;
}) {
  return (
    <div className={cn('inline-flex items-center gap-2.5 select-none', className)}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/connect-logo.png"
        alt="Connect logo"
        width={size}
        height={size}
        style={{ width: size, height: size, objectFit: 'contain' }}
        className="shrink-0"
      />
      {showText && (
        <div className="min-w-0 leading-none">
          <p className="truncate text-sm font-semibold tracking-tight text-foreground">Connect</p>
          {subtitle && (
            <p className="mt-0.5 truncate text-[10px] text-muted-foreground">{subtitle}</p>
          )}
        </div>
      )}
    </div>
  );
}
