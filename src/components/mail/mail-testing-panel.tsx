'use client';

import React, { useState } from 'react';
import { Copy, RotateCcw, Send, Zap } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '@/lib/api-client';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Label } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { MailChaosConfig, MailSettingsData } from './types';

const FRAMEWORKS = ['laravel', 'nodemailer', 'nextjs', 'express', 'django', 'fastapi', 'symfony', 'wordpress'] as const;
type Framework = (typeof FRAMEWORKS)[number];

export function buildFrameworkSnippet(fw: Framework, settings: MailSettingsData | null): string {
  const host = settings?.host && settings.host !== '0.0.0.0' ? settings.host : '127.0.0.1';
  const port = settings?.port ?? 1025;
  const user = settings?.authMode === 'required' ? settings.authUsername || 'connect' : 'null';
  const enc = settings?.tlsMode === 'implicit' ? 'ssl' : settings?.tlsMode === 'starttls' ? 'tls' : 'null';

  switch (fw) {
    case 'laravel':
      return `MAIL_MAILER=smtp\nMAIL_HOST=${host}\nMAIL_PORT=${port}\nMAIL_USERNAME=${user}\nMAIL_PASSWORD=${settings?.authMode === 'required' ? 'your-password' : 'null'}\nMAIL_ENCRYPTION=${enc}\nMAIL_FROM_ADDRESS="test@example.test"\nMAIL_FROM_NAME="\${APP_NAME}"`;
    case 'nodemailer':
    case 'nextjs':
    case 'express':
      return `import nodemailer from 'nodemailer';\n\nconst transporter = nodemailer.createTransport({\n  host: '${host}',\n  port: ${port},\n  secure: ${settings?.tlsMode === 'implicit'},\n  ignoreTLS: ${settings?.tlsMode === 'off'},${settings?.authMode === 'required' ? `\n  auth: { user: '${settings.authUsername || 'connect'}', pass: process.env.SMTP_PASSWORD },` : ''}\n});\n\nawait transporter.sendMail({\n  from: 'app@example.test',\n  to: 'developer@example.test',\n  subject: 'Hello from Connect Mail',\n  text: 'Captured locally — never sent externally.',\n});`;
    case 'django':
      return `EMAIL_BACKEND = "django.core.mail.backends.smtp.EmailBackend"\nEMAIL_HOST = "${host}"\nEMAIL_PORT = ${port}\nEMAIL_USE_TLS = ${settings?.tlsMode === 'starttls' ? 'True' : 'False'}\nEMAIL_USE_SSL = ${settings?.tlsMode === 'implicit' ? 'True' : 'False'}`;
    case 'fastapi':
      return `import smtplib\nfrom email.message import EmailMessage\n\nmsg = EmailMessage()\nmsg["From"] = "app@example.test"\nmsg["To"] = "dev@example.test"\nmsg["Subject"] = "FastAPI test"\nmsg.set_content("Captured by HostQubix Connect.")\nwith smtplib.SMTP("${host}", ${port}) as s:\n    s.send_message(msg)`;
    case 'symfony':
      return `MAILER_DSN=smtp://${host}:${port}`;
    case 'wordpress':
      return `add_action('phpmailer_init', function ($phpmailer) {\n  $phpmailer->isSMTP();\n  $phpmailer->Host = '${host}';\n  $phpmailer->Port = ${port};\n  $phpmailer->SMTPAuth = ${settings?.authMode === 'required' ? 'true' : 'false'};\n});`;
  }
}

export function MailTestingPanel({
  settings,
  onSent,
  onChaosUpdated,
}: {
  settings: MailSettingsData | null;
  onSent: () => void;
  onChaosUpdated: () => void;
}) {
  const [kind, setKind] = useState<'text' | 'html' | 'attachment' | 'multipart'>('multipart');
  const [from, setFrom] = useState('sender@example.test');
  const [to, setTo] = useState('developer@example.test');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [sending, setSending] = useState(false);
  const [fw, setFw] = useState<Framework>('laravel');

  const [chaos, setChaos] = useState<MailChaosConfig>(
    settings?.chaos ?? {
      enabled: false,
      delayMs: 0,
      rejectConnections: false,
      errorMode: 'none',
      errorProbability: 1,
      errorMessage: 'Simulated SMTP failure',
    },
  );
  const [savingChaos, setSavingChaos] = useState(false);

  const handleSend = async () => {
    setSending(true);
    try {
      const res = await apiFetch<{ messageId: string; host: string; port: number }>('/api/mail/test/send', {
        method: 'POST',
        body: JSON.stringify({
          kind,
          from,
          to,
          subject: subject || undefined,
          body: body || undefined,
        }),
      });
      toast.success(`Captured test email via ${res.host}:${res.port}`);
      onSent();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSending(false);
    }
  };

  const handleSaveChaos = async (reset = false) => {
    setSavingChaos(true);
    try {
      const res = await apiFetch<{ chaos: MailChaosConfig }>('/api/mail/test/chaos', {
        method: 'POST',
        body: JSON.stringify(reset ? { reset: true } : chaos),
      });
      setChaos(res.chaos);
      toast.success(reset ? 'Chaos settings reset to defaults.' : 'Chaos settings saved.');
      onChaosUpdated();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSavingChaos(false);
    }
  };

  const snippet = buildFrameworkSnippet(fw, settings);

  return (
    <div className="space-y-5 px-5 pb-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-sm">
            <Send className="h-4 w-4" /> Send Local Test Email
          </CardTitle>
          <CardDescription>
            Sends strictly to the local Connect SMTP capture server ({settings?.host ?? '127.0.0.1'}:{settings?.port ?? 1025}). Never delivers externally.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1">
              <Label>Template</Label>
              <Select value={kind} onValueChange={(v) => setKind(v as typeof kind)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="multipart">Multipart + Attachments</SelectItem>
                  <SelectItem value="html">HTML Email</SelectItem>
                  <SelectItem value="text">Plain Text</SelectItem>
                  <SelectItem value="attachment">With Attachments</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label>From</Label>
              <Input value={from} onChange={(e) => setFrom(e.target.value)} className="text-xs" />
            </div>
            <div className="space-y-1">
              <Label>To</Label>
              <Input value={to} onChange={(e) => setTo(e.target.value)} className="text-xs" />
            </div>
          </div>
          <div className="space-y-1">
            <Label>Subject (optional)</Label>
            <Input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Auto-generated if empty" className="text-xs" />
          </div>
          <div className="space-y-1">
            <Label>Body (optional)</Label>
            <textarea
              value={body}
              onChange={(e) => setBody(e.target.value)}
              rows={3}
              placeholder="Custom message body…"
              className="w-full rounded-md border border-border bg-background p-2 text-xs"
            />
          </div>
          <Button size="sm" loading={sending} onClick={() => void handleSend()}>
            <Send className="h-3.5 w-3.5" /> Send Test Email
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-sm">
            <Zap className="h-4 w-4" /> SMTP Chaos Simulation
          </CardTitle>
          <CardDescription>Simulate latency, connection rejection, or 4xx/5xx failures. Disabled by default.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-xs">
          <div className="flex flex-wrap items-center gap-4">
            <label className="inline-flex items-center gap-2">
              <input type="checkbox" checked={chaos.enabled} onChange={(e) => setChaos((c) => ({ ...c, enabled: e.target.checked }))} />
              Enable chaos testing
            </label>
            <label className="inline-flex items-center gap-2">
              <input type="checkbox" checked={chaos.rejectConnections} onChange={(e) => setChaos((c) => ({ ...c, rejectConnections: e.target.checked }))} />
              Reject incoming SMTP connections (421)
            </label>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1">
              <Label>Response Delay (ms)</Label>
              <Input type="number" min={0} max={30000} value={chaos.delayMs} onChange={(e) => setChaos((c) => ({ ...c, delayMs: Number(e.target.value) || 0 }))} />
            </div>
            <div className="space-y-1">
              <Label>Error Mode</Label>
              <Select value={chaos.errorMode} onValueChange={(v) => setChaos((c) => ({ ...c, errorMode: v as MailChaosConfig['errorMode'] }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">None</SelectItem>
                  <SelectItem value="temporary_4xx">Temporary (451)</SelectItem>
                  <SelectItem value="permanent_5xx">Permanent (550)</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label>Probability (0–1)</Label>
              <Input type="number" step="0.1" min={0} max={1} value={chaos.errorProbability} onChange={(e) => setChaos((c) => ({ ...c, errorProbability: Number(e.target.value) }))} />
            </div>
          </div>
          <div className="flex gap-2">
            <Button size="sm" loading={savingChaos} onClick={() => void handleSaveChaos(false)}>Save Chaos Settings</Button>
            <Button size="sm" variant="outline" disabled={savingChaos} onClick={() => void handleSaveChaos(true)}>
              <RotateCcw className="h-3.5 w-3.5" /> Reset
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Framework SMTP Configuration</CardTitle>
          <CardDescription>Copy-ready snippets matched to your current Connect Mail host, port, auth, and TLS settings. Inside Docker, use <code>host.docker.internal</code> instead of <code>127.0.0.1</code>.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap gap-1">
            {FRAMEWORKS.map((f) => (
              <Button key={f} size="sm" variant={fw === f ? 'secondary' : 'outline'} className="h-7 text-[11px] capitalize" onClick={() => setFw(f)}>
                {f}
              </Button>
            ))}
          </div>
          <div className="relative">
            <pre className="rounded-md border border-border bg-muted/30 p-3 font-mono text-[11px] overflow-x-auto">{snippet}</pre>
            <Button
              size="sm"
              variant="ghost"
              className="absolute right-2 top-2 h-7 text-[11px]"
              onClick={() => {
                void navigator.clipboard.writeText(snippet);
                toast.success(`Copied ${fw} snippet`);
              }}
            >
              <Copy className="h-3 w-3" /> Copy
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
