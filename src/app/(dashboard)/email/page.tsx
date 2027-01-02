'use client';

import React from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  Copy,
  FlaskConical,
  Globe,
  Inbox,
  Mail,
  Plus,
  Send,
  SlidersHorizontal,
} from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '@/lib/api-client';
import { formatRelativeTime } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { formatBytes } from '@/components/mail/types';

interface OverviewResponse {
  listening: boolean;
  settings: {
    enabled: boolean;
    host: string;
    port: number;
    tlsMode: string;
    authMode: string;
    unknownRecipientPolicy: string;
    chaosEnabled: boolean;
  };
  counts: {
    totalMailboxes: number;
    activeMailboxes: number;
    totalDomains: number;
    totalAliases: number;
    totalMessages: number;
    totalDeliveries: number;
    unreadCount: number;
    receivedToday: number;
    errorCountToday: number;
    storageBytes: number;
  };
  recentMailboxes: Array<{
    id: string;
    displayName: string;
    address: string;
    totalMessages: number;
    unreadCount: number;
    status: string;
    lastReceivedAt: string | null;
  }>;
  recentEvents: Array<{
    id: string;
    eventType: string;
    severity: string;
    summary: string;
    createdAt: string;
  }>;
}

export default function EmailOverviewPage() {
  const { data, isLoading } = useQuery({
    queryKey: ['mail-overview'],
    queryFn: () => apiFetch<OverviewResponse>('/api/mail/overview'),
    refetchInterval: 8000,
  });

  const smtpText = `SMTP Host: ${data?.settings.host ?? '127.0.0.1'}\nSMTP Port: ${data?.settings.port ?? 1025}`;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button variant="outline" size="sm" asChild>
          <Link href="/email/testing"><FlaskConical className="h-3.5 w-3.5" /> Send Test Email</Link>
        </Button>
        <Button size="sm" asChild>
          <Link href="/email/mailboxes"><Plus className="h-3.5 w-3.5" /> Create Mailbox</Link>
        </Button>
      </div>

      {isLoading || !data ? (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <Skeleton className="h-24" /><Skeleton className="h-24" /><Skeleton className="h-24" /><Skeleton className="h-24" />
        </div>
      ) : (
        <>
          {/* SMTP Status Banner */}
          <Card>
            <CardContent className="flex flex-wrap items-center justify-between gap-4 py-4">
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
                  <Mail className="h-5 w-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold">Local SMTP Capture Server</span>
                    <Badge variant={data.listening ? 'outline' : 'destructive'} className="gap-1.5 text-[11px]">
                      <span className={`h-2 w-2 rounded-full ${data.listening ? 'bg-emerald-500' : 'bg-destructive'}`} />
                      {data.listening ? 'Listening' : 'Stopped'}
                    </Badge>
                    {data.settings.chaosEnabled && (
                      <Badge variant="outline" className="text-[11px] border-amber-500/50 text-amber-600 dark:text-amber-400">
                        Chaos Active
                      </Badge>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground font-mono mt-0.5">
                    {data.settings.host}:{data.settings.port} • policy: {data.settings.unknownRecipientPolicy} • TLS: {data.settings.tlsMode} • Auth: {data.settings.authMode}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" onClick={() => { void navigator.clipboard.writeText(smtpText); toast.success('Copied SMTP host & port'); }}>
                  <Copy className="h-3.5 w-3.5" /> Copy SMTP
                </Button>
                <Button variant="outline" size="sm" asChild>
                  <Link href="/email/settings"><SlidersHorizontal className="h-3.5 w-3.5" /> Configure</Link>
                </Button>
              </div>
            </CardContent>
          </Card>

          {/* Metrics Grid */}
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <Card>
              <CardHeader className="pb-1"><CardDescription>Mailboxes</CardDescription></CardHeader>
              <CardContent>
                <p className="text-2xl font-bold">{data.counts.totalMailboxes}</p>
                <p className="text-[11px] text-muted-foreground">{data.counts.activeMailboxes} active • {data.counts.totalDomains} domain(s) • {data.counts.totalAliases} alias(es)</p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-1"><CardDescription>Captured Messages</CardDescription></CardHeader>
              <CardContent>
                <p className="text-2xl font-bold">{data.counts.totalMessages}</p>
                <p className="text-[11px] text-muted-foreground">{data.counts.unreadCount} unread • {data.counts.receivedToday} today</p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-1"><CardDescription>Storage Used</CardDescription></CardHeader>
              <CardContent>
                <p className="text-2xl font-bold">{formatBytes(data.counts.storageBytes)}</p>
                <p className="text-[11px] text-muted-foreground">Shared raw .eml + attachments</p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-1"><CardDescription>SMTP Errors Today</CardDescription></CardHeader>
              <CardContent>
                <p className={`text-2xl font-bold ${data.counts.errorCountToday > 0 ? 'text-destructive' : ''}`}>{data.counts.errorCountToday}</p>
                <p className="text-[11px] text-muted-foreground">Capture-only (no external delivery)</p>
              </CardContent>
            </Card>
          </div>

          {/* Quick Actions */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Button variant="outline" className="h-auto justify-start gap-3 p-4" asChild>
              <Link href="/email/messages"><Inbox className="h-4 w-4 text-primary" /><div className="text-left"><p className="text-xs font-semibold">All Messages</p><p className="text-[11px] text-muted-foreground">Search across mailboxes</p></div></Link>
            </Button>
            <Button variant="outline" className="h-auto justify-start gap-3 p-4" asChild>
              <Link href="/email/mailboxes"><Send className="h-4 w-4 text-primary" /><div className="text-left"><p className="text-xs font-semibold">Manage Mailboxes</p><p className="text-[11px] text-muted-foreground">Create dedicated inboxes</p></div></Link>
            </Button>
            <Button variant="outline" className="h-auto justify-start gap-3 p-4" asChild>
              <Link href="/email/domains"><Globe className="h-4 w-4 text-primary" /><div className="text-left"><p className="text-xs font-semibold">Domains &amp; Aliases</p><p className="text-[11px] text-muted-foreground">Local .test routing rules</p></div></Link>
            </Button>
            <Button variant="outline" className="h-auto justify-start gap-3 p-4" asChild>
              <Link href="/email/testing"><FlaskConical className="h-4 w-4 text-primary" /><div className="text-left"><p className="text-xs font-semibold">Testing Tools</p><p className="text-[11px] text-muted-foreground">Composer &amp; chaos testing</p></div></Link>
            </Button>
          </div>

          {/* Mailboxes + Recent Activity */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <Card>
              <CardHeader className="flex flex-row items-center justify-between pb-3">
                <div>
                  <CardTitle className="text-sm">Mailboxes</CardTitle>
                  <CardDescription>Click any mailbox to open its full-width inbox.</CardDescription>
                </div>
                <Button variant="ghost" size="sm" asChild><Link href="/email/mailboxes">View all</Link></Button>
              </CardHeader>
              <CardContent className="divide-y divide-border">
                {data.recentMailboxes.map((mb) => (
                  <Link key={mb.id} href={`/email/mailboxes/${encodeURIComponent(mb.id)}`} className="flex items-center justify-between py-2.5 hover:bg-accent/30 px-2 rounded-md -mx-2 transition-colors">
                    <div className="min-w-0">
                      <p className="text-xs font-medium truncate">{mb.displayName}</p>
                      <p className="text-[11px] text-muted-foreground font-mono truncate">{mb.address}</p>
                    </div>
                    <div className="text-right shrink-0 ml-3">
                      <p className="text-xs font-mono">{mb.totalMessages} msg{mb.totalMessages === 1 ? '' : 's'}</p>
                      {mb.unreadCount > 0 && <Badge className="text-[10px] py-0">{mb.unreadCount} unread</Badge>}
                    </div>
                  </Link>
                ))}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between pb-3">
                <div>
                  <CardTitle className="text-sm">Recent Activity</CardTitle>
                  <CardDescription>SMTP ingestion, routing, and configuration events.</CardDescription>
                </div>
                <Button variant="ghost" size="sm" asChild><Link href="/email/logs">All logs</Link></Button>
              </CardHeader>
              <CardContent className="space-y-2.5">
                {data.recentEvents.length === 0 ? (
                  <p className="text-xs text-muted-foreground">No activity recorded yet. Send a test email to get started.</p>
                ) : (
                  data.recentEvents.slice(0, 7).map((e) => (
                    <div key={e.id} className="flex items-start gap-2 text-xs">
                      {e.severity === 'error' ? (
                        <AlertTriangle className="h-3.5 w-3.5 text-destructive mt-0.5 shrink-0" />
                      ) : (
                        <span className="h-1.5 w-1.5 rounded-full bg-primary mt-1.5 shrink-0" />
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="truncate">{e.summary}</p>
                        <p className="text-[10px] text-muted-foreground">{e.eventType} • {formatRelativeTime(e.createdAt)}</p>
                      </div>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
