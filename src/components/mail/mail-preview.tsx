'use client';

import React, { useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  ImageOff,
  MailOpen,
  Monitor,
  Paperclip,
  Send,
  Smartphone,
  Star,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '@/lib/api-client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { formatBytes, type MailMessageDetail } from './types';

type PreviewTab = 'html' | 'text' | 'source' | 'raw' | 'headers' | 'attachments' | 'analysis';

export function MailPreview({
  message,
  loading,
  allowRemoteImages,
  onToggleRemoteImages,
  onToggleRead,
  onToggleStar,
  onDelete,
  onTagsChanged,
  relayEnabled,
  projects,
  onAssignProject,
}: {
  message: MailMessageDetail | null;
  loading: boolean;
  allowRemoteImages: boolean;
  onToggleRemoteImages: () => void;
  onToggleRead: (m: MailMessageDetail) => void;
  onToggleStar: (m: MailMessageDetail) => void;
  onDelete: (m: MailMessageDetail) => void;
  onTagsChanged: () => void;
  relayEnabled: boolean;
  projects: Array<{ id: string; name: string }>;
  onAssignProject: (messageId: string, projectId: string | null) => void;
}) {
  const [tab, setTab] = useState<PreviewTab>('html');
  const [viewport, setViewport] = useState<'desktop' | 'mobile'>('desktop');
  const [rawContent, setRawContent] = useState<string | null>(null);
  const [newTag, setNewTag] = useState('');
  const [relayOpen, setRelayOpen] = useState(false);
  const [relayTo, setRelayTo] = useState('');
  const [relayConfirm, setRelayConfirm] = useState(false);
  const [relaying, setRelaying] = useState(false);

  const loadRaw = async (id: string) => {
    try {
      const res = await fetch(`/api/mail/messages/${encodeURIComponent(id)}/raw?inline=1`, {
        credentials: 'same-origin',
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setRawContent(await res.text());
    } catch (err) {
      toast.error(`Failed to load raw MIME: ${(err as Error).message}`);
    }
  };

  const handleCopy = (val: string, label: string) => {
    void navigator.clipboard.writeText(val);
    toast.success(`Copied ${label}`);
  };

  const handleAddTag = async () => {
    if (!message || !newTag.trim()) return;
    try {
      await apiFetch('/api/mail/tags', {
        method: 'POST',
        body: JSON.stringify({ messageIds: [message.id], tag: newTag.trim(), action: 'add' }),
      });
      setNewTag('');
      onTagsChanged();
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const handleRemoveTag = async (tag: string) => {
    if (!message) return;
    try {
      await apiFetch('/api/mail/tags', {
        method: 'POST',
        body: JSON.stringify({ messageIds: [message.id], tag, action: 'remove' }),
      });
      onTagsChanged();
    } catch (err) {
      toast.error((err as Error).message);
    }
  };

  const handleRelay = async () => {
    if (!message || !relayTo.trim() || !relayConfirm) return;
    setRelaying(true);
    try {
      await apiFetch(`/api/mail/messages/${encodeURIComponent(message.id)}/relay`, {
        method: 'POST',
        body: JSON.stringify({ to: relayTo.trim(), confirm: true }),
      });
      toast.success(`Relayed message to ${relayTo.trim()}`);
      setRelayOpen(false);
      setRelayTo('');
      setRelayConfirm(false);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setRelaying(false);
    }
  };

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center p-8 text-xs text-muted-foreground">
        Loading email…
      </div>
    );
  }

  if (!message) {
    return (
      <div className="flex h-full flex-col items-center justify-center p-8 text-center">
        <MailOpen className="mb-3 h-10 w-10 text-muted-foreground/40" />
        <p className="text-sm font-medium">Select a message to inspect</p>
        <p className="mt-1 text-xs text-muted-foreground">
          HTML preview runs inside an isolated sandbox with remote images blocked by default.
        </p>
      </div>
    );
  }

  const tabs: Array<{ id: PreviewTab; label: string }> = [
    { id: 'html', label: 'HTML Preview' },
    { id: 'text', label: 'Plain Text' },
    { id: 'source', label: 'HTML Source' },
    { id: 'raw', label: 'Raw MIME' },
    { id: 'headers', label: 'Headers' },
    { id: 'attachments', label: `Attachments (${message.attachments.length})` },
    { id: 'analysis', label: `Analysis (${message.analysis.score})` },
  ];

  const srcDoc = message.sanitizedHtml
    ? `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src ${allowRemoteImages ? 'http: https: data: ' : 'data: '}http://127.0.0.1:*; font-src data:;"><style>body{margin:0;padding:12px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:#fff;color:#0f172a;word-break:break-word;}img{max-width:100%;height:auto;}</style></head><body>${message.sanitizedHtml}</body></html>`
    : '';

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Header & actions */}
      <div className="border-b border-border p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-semibold leading-snug break-words">
              {message.subject || '(no subject)'}
            </h2>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <button
                type="button"
                className="inline-flex items-center gap-1 hover:text-foreground"
                onClick={() => handleCopy(message.fromAddress || message.smtpEnvelopeFrom, 'sender address')}
              >
                <span className="font-medium text-foreground">From:</span> {message.fromHeader || message.smtpEnvelopeFrom || 'unknown'}
                <Copy className="h-3 w-3 opacity-60" />
              </button>
              <button
                type="button"
                className="inline-flex items-center gap-1 hover:text-foreground"
                onClick={() => handleCopy(message.toHeader || message.smtpEnvelopeTo.join(', '), 'recipient address')}
              >
                <span className="font-medium text-foreground">To:</span> {message.toHeader || message.smtpEnvelopeTo.join(', ') || 'unknown'}
              </button>
              <span>{formatBytes(message.sizeBytes)}</span>
              <span>{new Date(message.receivedAt).toLocaleString()}</span>
            </div>
            {(message.ccHeader || message.bccHeader || message.replyToHeader) && (
              <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground">
                {message.ccHeader && <span>Cc: {message.ccHeader}</span>}
                {message.bccHeader && <span>Bcc: {message.bccHeader}</span>}
                {message.replyToHeader && <span>Reply-To: {message.replyToHeader}</span>}
              </div>
            )}
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => onToggleStar(message)} title={message.isStarred ? 'Unstar' : 'Star'}>
              <Star className={cn('h-3.5 w-3.5', message.isStarred && 'fill-amber-400 text-amber-400')} />
            </Button>
            <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => onToggleRead(message)} title={message.isRead ? 'Mark unread' : 'Mark read'}>
              <MailOpen className="h-3.5 w-3.5" />
            </Button>
            <Button variant="ghost" size="icon" className="h-7 w-7" asChild title="Export as EML">
              <a href={message.rawUrl} download>
                <Download className="h-3.5 w-3.5" />
              </a>
            </Button>
            {relayEnabled && (
              <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => setRelayOpen((v) => !v)} title="Relay to allowlisted SMTP recipient">
                <Send className="h-3.5 w-3.5" />
              </Button>
            )}
            <Button variant="ghost" size="icon" className="h-7 w-7 text-destructive hover:text-destructive" onClick={() => onDelete(message)} title="Delete message">
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>

        {/* Tags & Project assignment */}
        <div className="flex flex-wrap items-center gap-1.5">
          {message.tags.map((t) => (
            <Badge key={t} variant="outline" className="gap-1 text-[10px] py-0">
              <Tag className="h-2.5 w-2.5" />
              {t}
              <button type="button" onClick={() => void handleRemoveTag(t)} className="hover:text-destructive" aria-label={`Remove tag ${t}`}>
                <X className="h-2.5 w-2.5" />
              </button>
            </Badge>
          ))}
          <form
            className="inline-flex items-center gap-1"
            onSubmit={(e) => {
              e.preventDefault();
              void handleAddTag();
            }}
          >
            <Input
              value={newTag}
              onChange={(e) => setNewTag(e.target.value)}
              placeholder="+ tag"
              className="h-6 w-24 text-[11px] px-2"
            />
          </form>
          {projects.length > 0 && (
            <div className="ml-auto w-44">
              <Select
                value={message.projectId ?? '__none__'}
                onValueChange={(v) => onAssignProject(message.id, v === '__none__' ? null : v)}
              >
                <SelectTrigger className="h-7 text-[11px]" aria-label="Associate project">
                  <SelectValue placeholder="No project" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">No project</SelectItem>
                  {projects.map((p) => (
                    <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
        </div>

        {relayOpen && (
          <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 space-y-2 text-xs">
            <div className="flex items-center gap-2 font-medium text-amber-600 dark:text-amber-400">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              Warning: Relaying sends a REAL email via your configured external SMTP provider.
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                value={relayTo}
                onChange={(e) => setRelayTo(e.target.value)}
                placeholder="allowlisted@example.com"
                className="h-7 max-w-xs text-xs"
              />
              <label className="inline-flex items-center gap-1.5">
                <input type="checkbox" checked={relayConfirm} onChange={(e) => setRelayConfirm(e.target.checked)} />
                Confirm real send
              </label>
              <Button size="sm" className="h-7 text-xs" disabled={!relayTo.trim() || !relayConfirm} loading={relaying} onClick={() => void handleRelay()}>
                Send Relay
              </Button>
            </div>
          </div>
        )}

        {/* Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex flex-wrap gap-1">
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setTab(t.id);
                  if (t.id === 'raw') void loadRaw(message.id);
                }}
                className={cn(
                  'rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                  tab === t.id
                    ? 'bg-accent text-foreground'
                    : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground',
                )}
              >
                {t.label}
              </button>
            ))}
          </div>
          {tab === 'html' && message.htmlBody && (
            <div className="flex items-center gap-1">
              {message.hasRemoteImages && (
                <Button variant="outline" size="sm" className="h-7 text-[11px] gap-1" onClick={onToggleRemoteImages}>
                  <ImageOff className="h-3 w-3" />
                  {allowRemoteImages ? 'Block remote images' : 'Load remote images'}
                </Button>
              )}
              <Button variant={viewport === 'desktop' ? 'secondary' : 'ghost'} size="icon" className="h-7 w-7" onClick={() => setViewport('desktop')} title="Desktop width">
                <Monitor className="h-3.5 w-3.5" />
              </Button>
              <Button variant={viewport === 'mobile' ? 'secondary' : 'ghost'} size="icon" className="h-7 w-7" onClick={() => setViewport('mobile')} title="Mobile width (390px)">
                <Smartphone className="h-3.5 w-3.5" />
              </Button>
            </div>
          )}
        </div>
      </div>

      {/* Tab Body */}
      <div className="flex-1 overflow-auto p-4">
        {tab === 'html' && (
          message.htmlBody ? (
            <div className="flex justify-center">
              <iframe
                title={`Email preview: ${message.subject}`}
                sandbox=""
                srcDoc={srcDoc}
                className={cn(
                  'min-h-[460px] rounded-md border border-border bg-white transition-all',
                  viewport === 'mobile' ? 'w-[390px]' : 'w-full',
                )}
              />
            </div>
          ) : (
            <div className="rounded-md border border-border bg-muted/30 p-4 text-xs text-muted-foreground">
              No HTML body present. View the <strong>Plain Text</strong> tab instead.
            </div>
          )
        )}

        {tab === 'text' && (
          <pre className="whitespace-pre-wrap break-words rounded-md border border-border bg-muted/20 p-4 font-mono text-xs leading-relaxed">
            {message.textBody || '(No plain-text alternative in this message)'}
          </pre>
        )}

        {tab === 'source' && (
          <div className="space-y-2">
            <div className="flex justify-end">
              <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => handleCopy(message.htmlBody || '', 'HTML source')}>
                <Copy className="h-3 w-3" /> Copy HTML
              </Button>
            </div>
            <pre className="whitespace-pre-wrap break-all rounded-md border border-border bg-muted/20 p-4 font-mono text-[11px] leading-relaxed">
              {message.htmlBody || '(No HTML source)'}
            </pre>
          </div>
        )}

        {tab === 'raw' && (
          <div className="space-y-2">
            <div className="flex justify-between items-center">
              <button type="button" className="text-xs text-muted-foreground hover:text-foreground inline-flex items-center gap-1" onClick={() => handleCopy(message.messageIdHeader || message.id, 'Message-ID')}>
                Message-ID: <span className="font-mono">{message.messageIdHeader || message.id}</span>
                <Copy className="h-3 w-3" />
              </button>
              <Button variant="outline" size="sm" className="h-7 text-xs" asChild>
                <a href={message.rawUrl} download>
                  <Download className="h-3 w-3" /> Download .eml
                </a>
              </Button>
            </div>
            <pre className="whitespace-pre-wrap break-all rounded-md border border-border bg-muted/20 p-4 font-mono text-[11px] leading-relaxed">
              {rawContent ?? 'Loading raw RFC 822 source…'}
            </pre>
          </div>
        )}

        {tab === 'headers' && (
          <div className="space-y-4 text-xs">
            <div className="rounded-md border border-border p-3 space-y-1">
              <p className="font-semibold mb-1.5">SMTP Envelope</p>
              <div className="grid grid-cols-[120px_1fr] gap-1 font-mono text-[11px]">
                <span className="text-muted-foreground">MAIL FROM</span>
                <span>{message.smtpEnvelopeFrom || '<>'}</span>
                <span className="text-muted-foreground">RCPT TO</span>
                <span>{message.smtpEnvelopeTo.join(', ') || '(none)'}</span>
                <span className="text-muted-foreground">Remote IP</span>
                <span>{String(message.sessionMeta?.remoteAddress ?? 'n/a')}</span>
                <span className="text-muted-foreground">TLS</span>
                <span>{message.sessionMeta?.secure ? 'Encrypted' : 'Plain'}</span>
              </div>
            </div>

            <div className="rounded-md border border-border overflow-hidden">
              <table className="w-full text-[11px]">
                <thead className="bg-muted/40 border-b border-border">
                  <tr>
                    <th className="text-left px-3 py-2 font-medium w-44">Header</th>
                    <th className="text-left px-3 py-2 font-medium">Value</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border font-mono">
                  {Object.entries(message.headers).map(([k, v]) => (
                    <tr key={k}>
                      <td className="px-3 py-1.5 text-muted-foreground align-top break-all">{k}</td>
                      <td className="px-3 py-1.5 break-all">{Array.isArray(v) ? v.join('\n') : v}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {message.mimeStructure.length > 0 && (
              <div className="rounded-md border border-border p-3 space-y-1">
                <p className="font-semibold mb-1.5">MIME Structure</p>
                <ul className="space-y-1 font-mono text-[11px]">
                  {message.mimeStructure.map((node, i) => (
                    <li key={`${node.part}-${i}`} className="flex flex-wrap gap-2">
                      <span className="text-muted-foreground">{node.part}</span>
                      <span>{node.contentType}</span>
                      {node.filename && <span className="text-primary">{node.filename}</span>}
                      {node.sizeBytes !== undefined && <span className="text-muted-foreground">({formatBytes(node.sizeBytes)})</span>}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        {tab === 'attachments' && (
          message.attachments.length === 0 ? (
            <p className="text-xs text-muted-foreground">No attachments on this message.</p>
          ) : (
            <div className="space-y-2">
              {message.attachments.map((att) => (
                <div key={att.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border p-3 text-xs">
                  <div className="min-w-0 flex items-center gap-2.5">
                    <Paperclip className="h-4 w-4 shrink-0 text-muted-foreground" />
                    <div className="min-w-0">
                      <p className="font-medium truncate">{att.filename}</p>
                      <p className="text-[11px] text-muted-foreground font-mono">
                        {att.contentType} • {formatBytes(att.sizeBytes)} • {att.isInline ? 'inline' : 'attachment'}
                        {att.contentId ? ` • cid:${att.contentId}` : ''}
                      </p>
                      <p className="text-[10px] text-muted-foreground font-mono truncate">SHA-256: {att.sha256}</p>
                    </div>
                  </div>
                  <Button variant="outline" size="sm" className="h-7 text-xs" asChild>
                    <a href={att.downloadUrl} download={att.filename}>
                      <Download className="h-3 w-3" /> Download
                    </a>
                  </Button>
                </div>
              ))}
            </div>
          )
        )}

        {tab === 'analysis' && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="rounded-md border border-border p-3">
                <p className="text-[11px] text-muted-foreground">Quality Score</p>
                <p className="text-xl font-bold mt-0.5">{message.analysis.score}/100</p>
              </div>
              <div className="rounded-md border border-border p-3">
                <p className="text-[11px] text-muted-foreground">HTML Size</p>
                <p className="text-sm font-semibold mt-1">{formatBytes(message.analysis.htmlSizeBytes)}</p>
              </div>
              <div className="rounded-md border border-border p-3">
                <p className="text-[11px] text-muted-foreground">Images / Remote</p>
                <p className="text-sm font-semibold mt-1">{message.analysis.imageCount} / {message.analysis.remoteImageCount}</p>
              </div>
              <div className="rounded-md border border-border p-3">
                <p className="text-[11px] text-muted-foreground">Links / Missing Alt</p>
                <p className="text-sm font-semibold mt-1">{message.analysis.linkCount} / {message.analysis.missingAltCount}</p>
              </div>
            </div>

            {message.analysis.issues.length === 0 ? (
              <div className="flex items-center gap-2 rounded-md border border-emerald-500/40 bg-emerald-500/10 p-3 text-emerald-700 dark:text-emerald-400">
                <Check className="h-4 w-4" />
                No issues detected by HostQubix Connect email checks.
              </div>
            ) : (
              <div className="space-y-2">
                {message.analysis.issues.map((issue, idx) => (
                  <div
                    key={`${issue.code}-${idx}`}
                    className={cn(
                      'rounded-md border p-3 flex items-start gap-2',
                      issue.severity === 'error'
                        ? 'border-destructive/50 bg-destructive/10 text-destructive'
                        : issue.severity === 'warning'
                          ? 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                          : 'border-border bg-muted/20',
                    )}
                  >
                    <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                    <div>
                      <p className="font-medium uppercase text-[10px] tracking-wider">{issue.severity} • {issue.code}</p>
                      <p className="mt-0.5">{issue.message}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <p className="text-[11px] text-muted-foreground">
              Note: These checks are implemented natively in Node.js and do not claim exact parity with external engines such as SpamAssassin or Mailpit&apos;s HTML client matrix.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
