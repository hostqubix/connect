'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Activity,
  Bell,
  BookOpen,
  Cloud,
  Cpu,
  FolderGit2,
  FlaskConical,
  Globe,
  HardDrive,
  HeartPulse,
  Inbox,
  LayoutDashboard,
  LogOut,
  Mail,
  Menu,
  Moon,
  Network,
  Radio,
  ScrollText,
  Send,
  Server,
  Settings,
  Shield,
  SlidersHorizontal,
  Stethoscope,
  Sun,
  Terminal,
  Webhook,
  X,
  Zap,
} from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '@/lib/api-client';
import { cn } from '@/lib/utils';
import { ConnectLogo } from '@/components/shared/connect-logo';
import { useGlobalProgress } from '@/components/shared/top-progress-bar';
import { useTheme } from '@/components/providers';
import { Button } from '@/components/ui/button';

interface NavGroup {
  label: string;
  items: Array<{ href: string; label: string; icon: React.ReactNode }>;
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Workspace',
    items: [
      { href: '/', label: 'Overview', icon: <LayoutDashboard className="h-4 w-4" /> },
      { href: '/projects', label: 'My Projects', icon: <FolderGit2 className="h-4 w-4" /> },
      { href: '/discovery', label: 'Port Discovery', icon: <Radio className="h-4 w-4" /> },
    ],
  },
  {
    label: 'Cloudflare',
    items: [
      { href: '/cloudflare/accounts', label: 'Accounts', icon: <Cloud className="h-4 w-4" /> },
      { href: '/cloudflare/domains', label: 'Domains & DNS', icon: <Globe className="h-4 w-4" /> },
      { href: '/cloudflare/tunnels', label: 'Tunnels', icon: <Network className="h-4 w-4" /> },
      { href: '/quick-tunnels', label: 'Quick Tunnels', icon: <Zap className="h-4 w-4" /> },
    ],
  },
  {
    label: 'Developer Tools',
    items: [
      { href: '/traffic', label: 'Traffic Inspector', icon: <Activity className="h-4 w-4" /> },
      { href: '/devtools/api-client', label: 'API Client', icon: <Send className="h-4 w-4" /> },
      { href: '/devtools/webhooks', label: 'Webhooks', icon: <Webhook className="h-4 w-4" /> },
      { href: '/devtools/diagnostics', label: 'Diagnostics', icon: <Stethoscope className="h-4 w-4" /> },
    ],
  },
  {
    label: 'Email',
    items: [
      { href: '/email', label: 'Email Overview', icon: <Mail className="h-4 w-4" /> },
      { href: '/email/messages', label: 'All Messages', icon: <Inbox className="h-4 w-4" /> },
      { href: '/email/mailboxes', label: 'Mailboxes', icon: <Send className="h-4 w-4" /> },
      { href: '/email/domains', label: 'Domains & Aliases', icon: <Globe className="h-4 w-4" /> },
      { href: '/email/testing', label: 'Testing Tools', icon: <FlaskConical className="h-4 w-4" /> },
      { href: '/email/settings', label: 'SMTP Settings', icon: <SlidersHorizontal className="h-4 w-4" /> },
      { href: '/email/logs', label: 'Email Logs', icon: <ScrollText className="h-4 w-4" /> },
    ],
  },
  {
    label: 'Monitoring',
    items: [
      { href: '/monitoring', label: 'Health Checks', icon: <HeartPulse className="h-4 w-4" /> },
    ],
  },
  {
    label: 'Infrastructure',
    items: [
      { href: '/infrastructure/cloudflared', label: 'cloudflared', icon: <Terminal className="h-4 w-4" /> },
      { href: '/infrastructure/gateway', label: 'Gateway', icon: <Server className="h-4 w-4" /> },
      { href: '/infrastructure/processes', label: 'Processes & Jobs', icon: <Cpu className="h-4 w-4" /> },
    ],
  },
  {
    label: 'Observability',
    items: [
      { href: '/logs/cloudflare-api', label: 'Cloudflare API Logs', icon: <ScrollText className="h-4 w-4" /> },
      { href: '/logs/system', label: 'System & Audit Logs', icon: <Shield className="h-4 w-4" /> },
    ],
  },
  {
    label: 'Settings',
    items: [
      { href: '/settings/storage', label: 'Storage & Backups', icon: <HardDrive className="h-4 w-4" /> },
      { href: '/settings', label: 'Settings', icon: <Settings className="h-4 w-4" /> },
      { href: '/help', label: 'Help & Docs', icon: <BookOpen className="h-4 w-4" /> },
    ],
  },
];

export interface ShellUser {
  id: string;
  fullName: string;
  email: string;
  avatarInitials: string | null;
  roles: string[];
}

export function DashboardShell({
  user,
  children,
}: {
  user: ShellUser;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const progress = useGlobalProgress();
  const { theme, setTheme } = useTheme();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
      progress.start();
      router.push('/login');
      router.refresh();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setLoggingOut(false);
    }
  };

  const toggleTheme = () => {
    setTheme(theme === 'dark' ? 'light' : 'dark');
  };

  const SidebarContent = (
    <div className="flex h-full flex-col">
      <div className="flex h-14 items-center border-b border-border px-4">
        <Link href="/" className="flex items-center">
          <ConnectLogo size={26} showText subtitle="Local Dev & Tunnels" />
        </Link>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-5">
        {NAV_GROUPS.map((group) => (
          <div key={group.label}>
            <p className="mb-1.5 px-2 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
              {group.label}
            </p>
            <ul className="space-y-0.5">
              {group.items.map((item) => {
                const active =
                  item.href === '/' || item.href === '/email'
                    ? pathname === item.href
                    : pathname === item.href || pathname.startsWith(`${item.href}/`);
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      onClick={() => setMobileOpen(false)}
                      className={cn(
                        'flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors',
                        active
                          ? 'bg-accent text-foreground'
                          : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground',
                      )}
                    >
                      {item.icon}
                      <span className="truncate">{item.label}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      <div className="border-t border-border p-3">
        <div className="flex items-center gap-2.5 rounded-md px-2 py-1.5">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-secondary text-[11px] font-semibold">
            {user.avatarInitials || 'HQ'}
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-medium">{user.fullName}</p>
            <p className="truncate text-[10px] text-muted-foreground">{user.email}</p>
          </div>
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            onClick={handleLogout}
            loading={loggingOut}
            title="Sign out"
            aria-label="Sign out"
          >
            <LogOut className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-background">
      {/* Desktop Sidebar */}
      <aside className="hidden w-60 shrink-0 border-r border-border bg-sidebar text-sidebar-foreground lg:block">
        <div className="sticky top-0 h-screen">{SidebarContent}</div>
      </aside>

      {/* Mobile Sidebar */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="fixed inset-0 bg-black/50" onClick={() => setMobileOpen(false)} />
          <aside className="relative z-10 w-64 bg-sidebar text-sidebar-foreground border-r border-border h-full">
            <Button
              variant="ghost"
              size="icon"
              className="absolute right-2 top-2.5"
              onClick={() => setMobileOpen(false)}
            >
              <X className="h-4 w-4" />
            </Button>
            {SidebarContent}
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-border bg-background/95 px-4 backdrop-blur-sm">
          <div className="flex items-center gap-3">
            <Button
              variant="ghost"
              size="icon"
              className="lg:hidden"
              onClick={() => setMobileOpen(true)}
            >
              <Menu className="h-4 w-4" />
            </Button>
            <span className="text-xs text-muted-foreground font-mono">
              {pathname === '/' ? 'overview' : pathname.slice(1)}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="icon" onClick={toggleTheme} title="Toggle theme">
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </Button>
            <Button variant="ghost" size="icon" asChild title="Notifications">
              <Link href="/logs/system">
                <Bell className="h-4 w-4" />
              </Link>
            </Button>
          </div>
        </header>
        <main className="flex-1 p-5 lg:p-6 max-w-[1440px] w-full mx-auto">{children}</main>
      </div>
    </div>
  );
}
