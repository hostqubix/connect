'use client';

import React, { Suspense, createContext, useCallback, useContext, useEffect, useState, useSyncExternalStore } from 'react';
import { QueryClient, QueryClientProvider, keepPreviousData } from '@tanstack/react-query';
import { Toaster } from 'sonner';
import { GlobalProgressBarProvider } from '@/components/shared/top-progress-bar';

type Theme = 'dark' | 'light' | 'system';

const themeListeners = new Set<() => void>();

function subscribeTheme(callback: () => void) {
  themeListeners.add(callback);
  const onStorage = (ev: StorageEvent) => {
    if (ev.key === 'hqx-theme') callback();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    themeListeners.delete(callback);
    window.removeEventListener('storage', onStorage);
  };
}

function getThemeSnapshot(): Theme {
  const saved = window.localStorage.getItem('hqx-theme');
  if (saved === 'light' || saved === 'dark' || saved === 'system') return saved;
  return 'dark';
}

function getServerThemeSnapshot(): Theme {
  return 'dark';
}

const ThemeContext = createContext<{
  theme: Theme;
  setTheme: (t: Theme) => void;
}>({
  theme: 'dark',
  setTheme: () => {},
});

export function useTheme() {
  return useContext(ThemeContext);
}

export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 10_000,
            retry: 1,
            refetchOnWindowFocus: false,
            placeholderData: keepPreviousData,
          },
        },
      }),
  );

  // Hydrates safely with server snapshot ('dark'), then syncs client localStorage with zero mismatch
  const theme = useSyncExternalStore(subscribeTheme, getThemeSnapshot, getServerThemeSnapshot);

  useEffect(() => {
    const root = document.documentElement;
    const isDark =
      theme === 'dark' ||
      (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    root.classList.toggle('dark', isDark);
  }, [theme]);

  const setTheme = useCallback((t: Theme) => {
    window.localStorage.setItem('hqx-theme', t);
    themeListeners.forEach((cb) => cb());
  }, []);

  return (
    <ThemeContext.Provider value={{ theme, setTheme }}>
      <QueryClientProvider client={queryClient}>
        <Suspense fallback={null}>
          <GlobalProgressBarProvider>{children}</GlobalProgressBarProvider>
        </Suspense>
        <Toaster richColors position="bottom-right" />
      </QueryClientProvider>
    </ThemeContext.Provider>
  );
}
