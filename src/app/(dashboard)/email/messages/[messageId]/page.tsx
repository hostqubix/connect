'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Archive,
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ImageOff,
  MailOpen,
  Monitor,
  Paperclip,
  RotateCcw,
  Smartphone,
  Star,
  Tablet,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '@/lib/api-client';
import { cn } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { formatBytes } from '@/components/mail/types';
import type { MailDeliveryDetail } from '@/server/mail/types';

type Tab = 'html' | 'text' | 'headers' | 'source' | 'raw' | 'attachments' | 'analysis';

export default function EmailDetailPage() {
  const params = useParams<{ messageId: string }>();
  const router = useRouter();
  const qc = useQueryClient();
  const deliveryId = decodeURIComponent(params.messageId || '');

  const [tab, setTab] = useState<Tab>('html');
  const [viewport, setViewport] = useState<'desktop' | 'tablet' | 'mobile'>('desktop');
  const [allowRemoteImages, setAllowRemoteImages] = useState(false);
  const [rawText, setRawText] = useState<string | null>(null);

  const { data: msg, isLoading } = useQuery({
    queryKey: ['mail-delivery-detail', deliveryId, allowRemoteImages],
    enabled: Boolean(deliveryId),
    queryFn: () =>
      apiFetch<MailDeliveryDetail>(
        `/api/mail/deliveries/${encodeURIComponent(deliveryId)}?allowRemoteImages=${allowRemoteImages ? '1' : '0'}`,
      ),
  });

  // Automatically mark unread delivery as read when opened
  useEffect(() => {
    if (msg && !msg.isRead) {
      void apiFetch(`/api/mail/deliveries/${encodeURIComponent(msg.deliveryId)}`, {
        method: 'PATCH',
        body: JSON.stringify({ isRead: true }),
      }).then(() => {
        void qc.invalidateQueries({ queryKey: ['mail-deliveries'] });
        void qc.invalidateQueries({ queryKey: ['mail-overview'] });
      });
    }
  }, [msg, qc]);

  const loadRaw = async () => {
    if (!msg) return;
    const res = await fetch(`${msg.rawUrl}?inline=1`, { credentials: 'same-origin' });
    if (res.ok) setRawText(await res.text());
  };

  if (isLoading || !msg) {
    return (
      <div className="space-y-4">
        <Button variant="ghost" size="sm" asChild><Link href="/email/messages"><ArrowLeft className="h-3.5 w-3.5" /> Back to Messages</Link></Button>
        <div className="rounded-lg border border-border p-10 text-center text-xs text-muted-foreground">
          {isLoading ? 'Loading email…' : 'Email delivery not found.'}
        </div>
      </div>
    );
  }

  const refresh = () => void qc.invalidateQueries({ queryKey: ['mail-delivery-detail', deliveryId] });
  const srcDoc = msg.sanitizedHtml
    ? `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src ${allowRemoteImages ? 'http: https: data: ' : 'data: '}http://127.0.0.1:*; font-src data:;"><style>body{margin:0;padding:16px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:#ffffff;color:#0f172a;word-break:break-word;}img{max-width:100%;height:auto;}</style></head><body>${msg.sanitizedHtml}</body></html>`
    : '';

  return (
    <div className="space-y-4">
      {/* Top navigation & actions */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" asChild>
            <Link href={`/email/mailboxes/${encodeURIComponent(msg.mailboxId)}`}>
              <ArrowLeft className="h-3.5 w-3.5" /> {msg.mailboxDisplayName}
            </Link>
          </Button>
          <Button variant="ghost" size="icon" className="h-8 w-8" disabled={!msg.prevDeliveryId} onClick={() => msg.prevDeliveryId && router.push(`/email/messages/${encodeURIComponent(msg.prevDeliveryId)}`)} title="Previous">
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Button variant="ghost" size="icon" className="h-8 w-8" disabled={!msg.nextDeliveryId} onClick={() => msg.nextDeliveryId && router.push(`/email/messages/${encodeURIComponent(msg.nextDeliveryId)}`)} title="Next">
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button variant="outline" size="sm" onClick={() => void apiFetch(`/api/mail/deliveries/${encodeURIComponent(msg.deliveryId)}`, { method: 'PATCH', body: JSON.stringify({ isStarred: !msg.isStarred }) }).then(refresh)}>
            <Star className={cn('h-3.5 w-3.5', msg.isStarred && 'fill-amber-400 text-amber-400')} /> {msg.isStarred ? 'Starred' : 'Star'}
          </Button>
          <Button variant="outline" size="sm" onClick={() => void apiFetch(`/api/mail/deliveries/${encodeURIComponent(msg.deliveryId)}`, { method: 'PATCH', body: JSON.stringify({ isRead: false }) }).then(() => toast.success('Marked unread'))}>
            <MailOpen className="h-3.5 w-3.5" /> Unread
          </Button>
          <Button variant="outline" size="sm" onClick={() => void apiFetch(`/api/mail/deliveries/${encodeURIComponent(msg.deliveryId)}`, { method: 'PATCH', body: JSON.stringify({ isArchived: !msg.isArchived }) }).then(refresh)}>
            <Archive className="h-3.5 w-3.5" /> {msg.isArchived ? 'Unarchive' : 'Archive'}
          </Button>
          <Button variant="outline" size="sm" asChild>
            <a href={msg.rawUrl} download><Download className="h-3.5 w-3.5" /> EML</a>
          </Button>
          {msg.isTrashed ? (
            <Button variant="outline" size="sm" onClick={() => void apiFetch(`/api/mail/deliveries/${encodeURIComponent(msg.deliveryId)}/restore`, { method: 'POST' }).then(refresh)}>
              <RotateCcw className="h-3.5 w-3.5" /> Restore
            </Button>
          ) : (
            <Button variant="destructive" size="sm" onClick={() => void apiFetch(`/api/mail/deliveries/${encodeURIComponent(msg.deliveryId)}`, { method: 'DELETE' }).then(() => { toast.success('Moved to trash'); router.push(`/email/mailboxes/${encodeURIComponent(msg.mailboxId)}`); })}>
              <Trash2 className="h-3.5 w-3.5" /> Delete
            </Button>
          )}
        </div>
      </div>

      {/* Metadata header */}
      <Card>
        <CardContent className="p-5 space-y-2">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <h1 className="text-xl font-semibold leading-snug">{msg.subject || '(no subject)'}</h1>
            <Badge variant="outline" className="font-mono text-[11px]">{msg.mailboxAddress} ({msg.routingReason})</Badge>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 text-xs text-muted-foreground">
            <div><span className="font-medium text-foreground">From:</span> {msg.fromHeader || msg.smtpEnvelopeFrom}</div>
            <div><span className="font-medium text-foreground">To:</span> {msg.toHeader || msg.smtpEnvelopeTo.join(', ')}</div>
            {msg.ccHeader && <div><span className="font-medium text-foreground">Cc:</span> {msg.ccHeader}</div>}
            {msg.bccHeader && <div><span className="font-medium text-foreground">Bcc:</span> {msg.bccHeader}</div>}
            <div><span className="font-medium text-foreground">Envelope RCPT TO:</span> <span className="font-mono">{msg.smtpEnvelopeTo.join(', ')}</span></div>
            <div><span className="font-medium text-foreground">Received:</span> {new Date(msg.receivedAt).toLocaleString()} • {formatBytes(msg.sizeBytes)}</div>
          </div>
        </CardContent>
      </Card>

      {/* Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1 border border-border rounded-lg p-1 bg-muted/20">
          {([
            ['html', 'HTML'],
            ['text', 'Plain Text'],
            ['headers', 'Headers'],
            ['source', 'HTML Source'],
            ['raw', 'Raw MIME'],
            ['attachments', `Attachments (${msg.attachments.length})`],
            ['analysis', `Analysis (${msg.analysis.score})`],
          ] as Array<[Tab, string]>).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => { setTab(id); if (id === 'raw') void loadRaw(); }}
              className={cn('px-3 py-1.5 rounded-md text-xs font-medium transition-colors', tab === id ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground')}
            >
              {label}
            </button>
          ))}
        </div>
        {tab === 'html' && msg.htmlBody && (
          <div className="flex items-center gap-1">
            {msg.hasRemoteImages && (
              <Button variant="outline" size="sm" className="h-8 text-xs" onClick={() => setAllowRemoteImages((v) => !v)}>
                <ImageOff className="h-3.5 w-3.5" /> {allowRemoteImages ? 'Block remote images' : 'Load remote images'}
              </Button>
            )}
            <Button variant={viewport === 'desktop' ? 'secondary' : 'ghost'} size="icon" className="h-8 w-8" onClick={() => setViewport('desktop')} title="Desktop"><Monitor className="h-3.5 w-3.5" /></Button>
            <Button variant={viewport === 'tablet' ? 'secondary' : 'ghost'} size="icon" className="h-8 w-8" onClick={() => setViewport('tablet')} title="Tablet"><Tablet className="h-3.5 w-3.5" /></Button>
            <Button variant={viewport === 'mobile' ? 'secondary' : 'ghost'} size="icon" className="h-8 w-8" onClick={() => setViewport('mobile')} title="Mobile"><Smartphone className="h-3.5 w-3.5" /></Button>
          </div>
        )}
      </div>

      {/* Content */}
      <Card>
        <CardContent className="p-4">
          {tab === 'html' && (
            msg.htmlBody ? (
              <div className="flex justify-center">
                <iframe
                  title={msg.subject || 'Email Preview'}
                  sandbox=""
                  srcDoc={srcDoc}
                  className={cn('min-h-[540px] rounded-md border border-border bg-white transition-all', viewport === 'mobile' ? 'w-[390px]' : viewport === 'tablet' ? 'w-[768px]' : 'w-full')}
                />
              </div>
            ) : (
              <pre className="whitespace-pre-wrap break-words font-mono text-xs p-2">{msg.textBody || '(Empty email body)'}</pre>
            )
          )}
          {tab === 'text' && (
            <div className="space-y-2">
              <div className="flex justify-end"><Button variant="outline" size="sm" onClick={() => { void navigator.clipboard.writeText(msg.textBody || ''); toast.success('Copied plain text'); }}><Copy className="h-3 w-3" /> Copy Text</Button></div>
              <pre className="whitespace-pre-wrap break-words font-mono text-xs p-3 rounded-md bg-muted/20 border border-border">{msg.textBody || '(No plain-text alternative)'}</pre>
            </div>
          )}
          {tab === 'source' && (
            <div className="space-y-2">
              <div className="flex justify-end"><Button variant="outline" size="sm" onClick={() => { void navigator.clipboard.writeText(msg.htmlBody || ''); toast.success('Copied HTML source'); }}><Copy className="h-3 w-3" /> Copy HTML</Button></div>
              <pre className="whitespace-pre-wrap break-all font-mono text-[11px] p-3 rounded-md bg-muted/20 border border-border">{msg.htmlBody || '(No HTML source)'}</pre>
            </div>
          )}
          {tab === 'raw' && (
            <pre className="whitespace-pre-wrap break-all font-mono text-[11px] p-3 rounded-md bg-muted/20 border border-border">{rawText ?? 'Loading raw MIME…'}</pre>
          )}
          {tab === 'headers' && (
            <div className="overflow-x-auto">
              <table className="w-full text-[11px] font-mono">
                <tbody className="divide-y divide-border">
                  {Object.entries(msg.headers).map(([k, v]) => (
                    <tr key={k}>
                      <td className="py-1.5 pr-4 text-muted-foreground align-top w-48">{k}</td>
                      <td className="py-1.5 break-all">{Array.isArray(v) ? v.join('\n') : v}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {tab === 'attachments' && (
            msg.attachments.length === 0 ? (
              <p className="text-xs text-muted-foreground">No attachments on this message.</p>
            ) : (
              <div className="space-y-2">
                {msg.attachments.map((att) => (
                  <div key={att.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border p-3 text-xs">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Paperclip className="h-4 w-4 text-muted-foreground shrink-0" />
                      <div className="min-w-0">
                        <p className="font-medium truncate">{att.filename}</p>
                        <p className="text-[11px] font-mono text-muted-foreground">{att.contentType} • {formatBytes(att.sizeBytes)} • SHA-256: {att.sha256.slice(0, 16)}…</p>
                      </div>
                    </div>
                    <Button variant="outline" size="sm" asChild><a href={att.downloadUrl} download={att.filename}><Download className="h-3.5 w-3.5" /> Download</a></Button>
                  </div>
                ))}
              </div>
            )
          )}
          {tab === 'analysis' && (
            <div className="space-y-3 text-xs">
              <p className="text-sm font-semibold">Quality Score: {msg.analysis.score}/100</p>
              {msg.analysis.issues.length === 0 ? (
                <p className="text-emerald-600 dark:text-emerald-400">No issues detected by native Connect Mail checks.</p>
              ) : (
                msg.analysis.issues.map((i, idx) => (
                  <div key={idx} className="flex items-start gap-2 rounded-md border border-border p-3">
                    <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0 text-amber-500" />
                    <div><p className="font-semibold uppercase text-[10px]">{i.severity} • {i.code}</p><p>{i.message}</p></div>
                  </div>
                ))
              )}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
