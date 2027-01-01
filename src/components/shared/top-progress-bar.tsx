'use client';

import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';

interface ProgressContextValue {
  start: () => void;
  setProgress: (value: number) => void;
  done: () => void;
  isActive: boolean;
}

const ProgressContext = createContext<ProgressContextValue>({
  start: () => {},
  setProgress: () => {},
  done: () => {},
  isActive: false,
});

export function useGlobalProgress(): ProgressContextValue {
  return useContext(ProgressContext);
}

/**
 * Global top-of-viewport navigation progress bar for Next.js App Router.
 * Activates on internal link clicks, programmatic `start()`, and popstate.
 * Never activates on background polling, health checks, or SSE streams.
 */
export function GlobalProgressBarProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [visible, setVisible] = useState(false);
  const [progress, setProgressState] = useState(0);

  const trickleRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const safetyRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hideRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimers = useCallback(() => {
    if (trickleRef.current) {
      clearInterval(trickleRef.current);
      trickleRef.current = null;
    }
    if (safetyRef.current) {
      clearTimeout(safetyRef.current);
      safetyRef.current = null;
    }
    if (hideRef.current) {
      clearTimeout(hideRef.current);
      hideRef.current = null;
    }
  }, []);

  const done = useCallback(() => {
    clearTimers();
    setProgressState(100);
    hideRef.current = setTimeout(() => {
      setVisible(false);
      setProgressState(0);
    }, 220);
  }, [clearTimers]);

  const start = useCallback(() => {
    clearTimers();
    setVisible(true);
    setProgressState(15);

    trickleRef.current = setInterval(() => {
      setProgressState((prev) => {
        if (prev >= 90) return prev;
        const step = prev < 50 ? 12 : prev < 75 ? 5 : 1.5;
        return Math.min(90, prev + step);
      });
    }, 240);

    // Safety cap: bar can never stay stuck indefinitely
    safetyRef.current = setTimeout(() => {
      done();
    }, 12_000);
  }, [clearTimers, done]);

  const setProgress = useCallback(
    (value: number) => {
      const clamped = Math.max(0, Math.min(100, value));
      setVisible(true);
      setProgressState(clamped);
      if (clamped >= 100) {
        done();
      }
    },
    [done],
  );

  // Complete bar whenever route changes
  const routeKey = `${pathname}?${searchParams?.toString() ?? ''}`;
  const prevRouteRef = useRef(routeKey);
  useEffect(() => {
    if (prevRouteRef.current !== routeKey) {
      prevRouteRef.current = routeKey;
      done();
    }
  }, [routeKey, done]);

  // Intercept internal anchor clicks & browser back/forward
  useEffect(() => {
    const onClick = (ev: MouseEvent) => {
      if (ev.defaultPrevented || ev.button !== 0) return;
      if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
      const anchor = (ev.target as HTMLElement | null)?.closest('a');
      if (!anchor) return;
      if (anchor.target && anchor.target !== '_self') return;
      if (anchor.hasAttribute('download')) return;

      const href = anchor.getAttribute('href');
      if (!href || href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('tel:')) {
        return;
      }

      try {
        const dest = new URL(href, window.location.href);
        if (dest.origin !== window.location.origin) return;
        const nextKey = `${dest.pathname}${dest.search}`;
        const curKey = `${window.location.pathname}${window.location.search}`;
        if (nextKey === curKey) return;
        start();
      } catch {
        // ignore invalid href
      }
    };

    const onPopState = () => {
      start();
    };

    document.addEventListener('click', onClick, true);
    window.addEventListener('popstate', onPopState);
    return () => {
      document.removeEventListener('click', onClick, true);
      window.removeEventListener('popstate', onPopState);
      clearTimers();
    };
  }, [start, clearTimers]);

  return (
    <ProgressContext.Provider value={{ start, setProgress, done, isActive: visible }}>
      {visible && (
        <div
          role="progressbar"
          aria-valuenow={Math.round(progress)}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Page loading progress"
          className="pointer-events-none fixed inset-x-0 top-0 z-[100] h-[2.5px] bg-transparent"
        >
          <div
            className="h-full bg-primary transition-[width,opacity] duration-200 ease-out"
            style={{
              width: `${progress}%`,
              opacity: progress >= 100 ? 0.6 : 1,
            }}
          />
        </div>
      )}
      {children}
    </ProgressContext.Provider>
  );
}
