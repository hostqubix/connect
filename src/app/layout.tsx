import type { Metadata } from 'next';
import { Providers } from '@/components/providers';
import './globals.css';

export const metadata: Metadata = {
  title: {
    default: 'Connect',
    template: '%s · Connect',
  },
  description:
    'Local-first development manager, Cloudflare Tunnel dashboard, health monitor, and HTTP traffic inspector.',
  manifest: '/manifest.json',
  icons: {
    icon: '/connect-logo.png',
    apple: '/connect-logo.png',
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark" suppressHydrationWarning>
      <body className="min-h-screen bg-background text-foreground antialiased">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
