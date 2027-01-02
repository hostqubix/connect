'use client';

import React, { useState } from 'react';
import { AlertTriangle, Save } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '@/lib/api-client';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Label } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { MailSettingsData } from './types';

export function MailSettingsPanel({
  settings,
  onSaved,
}: {
  settings: MailSettingsData | null;
  onSaved: () => void;
}) {
  const [form, setForm] = useState<MailSettingsData | null>(settings);
  const [authPassword, setAuthPassword] = useState('');
  const [relayPassword, setRelayPassword] = useState('');
  const [allowlistText, setAllowlistText] = useState((settings?.relayAllowlist ?? []).join('\n'));
  const [saving, setSaving] = useState(false);

  if (!form) {
    return <div className="p-6 text-xs text-muted-foreground">Loading settings…</div>;
  }

  const handleSave = async () => {
    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        enabled: form.enabled,
        host: form.host,
        port: form.port,
        allowRemote: form.allowRemote,
        maxSizeMb: form.maxSizeMb,
        maxRecipients: form.maxRecipients,
        maxConnections: form.maxConnections,
        maxMessages: form.maxMessages,
        maxStorageMb: form.maxStorageMb,
        retentionDays: form.retentionDays,
        tlsMode: form.tlsMode,
        tlsCertPath: form.tlsCertPath || null,
        tlsKeyPath: form.tlsKeyPath || null,
        authMode: form.authMode,
        authUsername: form.authUsername || null,
        relayEnabled: form.relayEnabled,
        relayHost: form.relayHost || null,
        relayPort: form.relayPort,
        relaySecure: form.relaySecure,
        relayUsername: form.relayUsername || null,
        unknownRecipientPolicy: form.unknownRecipientPolicy,
        autoCreateMailbox: form.autoCreateMailbox,
        trashRetentionDays: form.trashRetentionDays,
        relayAllowlist: allowlistText
          .split(/[\n,;]+/)
          .map((s) => s.trim())
          .filter(Boolean),
      };
      if (authPassword) payload.authPassword = authPassword;
      if (relayPassword) payload.relayPassword = relayPassword;

      const res = await apiFetch<{ settings: MailSettingsData; restartRequired: boolean }>('/api/mail/settings', {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      setAuthPassword('');
      setRelayPassword('');
      toast.success(
        res.restartRequired
          ? 'Settings saved. Restart connect-mail (`connect mail restart`) to apply listener changes.'
          : 'Mail settings saved.',
      );
      onSaved();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5 px-5 pb-6">
      <Card>
        <CardHeader>
          <CardTitle className="text-sm">SMTP Listener Configuration</CardTitle>
          <CardDescription>Changes to host, port, TLS, or auth require restarting <code>connect-mail</code>. Captured emails are never deleted by changing settings.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4 text-xs">
          <div className="flex flex-wrap gap-6">
            <label className="inline-flex items-center gap-2">
              <input type="checkbox" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} />
              Enable SMTP capture server
            </label>
            <label className="inline-flex items-center gap-2">
              <input type="checkbox" checked={form.allowRemote} onChange={(e) => setForm({ ...form, allowRemote: e.target.checked })} />
              Allow non-localhost binding (requires auth + TLS recommended)
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1">
              <Label>Bind Host</Label>
              <Input value={form.host} onChange={(e) => setForm({ ...form, host: e.target.value })} />
            </div>
            <div className="space-y-1">
              <Label>SMTP Port</Label>
              <Input type="number" min={1} max={65535} value={form.port} onChange={(e) => setForm({ ...form, port: Number(e.target.value) || 1025 })} />
            </div>
            <div className="space-y-1">
              <Label>Max Size (MiB)</Label>
              <Input type="number" min={1} max={100} value={form.maxSizeMb} onChange={(e) => setForm({ ...form, maxSizeMb: Number(e.target.value) || 25 })} />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1">
              <Label>Max Messages</Label>
              <Input type="number" min={10} max={50000} value={form.maxMessages} onChange={(e) => setForm({ ...form, maxMessages: Number(e.target.value) || 500 })} />
            </div>
            <div className="space-y-1">
              <Label>Retention (Days)</Label>
              <Input type="number" min={1} max={3650} value={form.retentionDays} onChange={(e) => setForm({ ...form, retentionDays: Number(e.target.value) || 30 })} />
            </div>
            <div className="space-y-1">
              <Label>Max Storage (MiB)</Label>
              <Input type="number" min={10} max={50000} value={form.maxStorageMb} onChange={(e) => setForm({ ...form, maxStorageMb: Number(e.target.value) || 1024 })} />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1">
              <Label>Unknown Recipient Policy</Label>
              <Select
                value={form.unknownRecipientPolicy}
                onValueChange={(v) => setForm({ ...form, unknownRecipientPolicy: v as MailSettingsData['unknownRecipientPolicy'] })}
              >
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="capture_all">Capture-All (Unassigned mailbox)</SelectItem>
                  <SelectItem value="catch_all">Catch-All Mailbox (per domain)</SelectItem>
                  <SelectItem value="strict">Strict (Reject unknown with 550)</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label>Trash Retention (Days)</Label>
              <Input type="number" min={1} max={365} value={form.trashRetentionDays} onChange={(e) => setForm({ ...form, trashRetentionDays: Number(e.target.value) || 7 })} />
            </div>
            <div className="flex items-end pb-2">
              <label className="inline-flex items-center gap-2">
                <input type="checkbox" checked={form.autoCreateMailbox} onChange={(e) => setForm({ ...form, autoCreateMailbox: e.target.checked })} />
                Auto-create mailboxes for unknown recipients
              </label>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1">
              <Label>TLS Mode</Label>
              <Select
                value={form.tlsMode}
                onValueChange={(v) => setForm({ ...form, tlsMode: v as MailSettingsData['tlsMode'] })}
              >
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="off">Plain SMTP (off)</SelectItem>
                  <SelectItem value="starttls">STARTTLS</SelectItem>
                  <SelectItem value="implicit">Implicit TLS (SMTPS)</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label>TLS Cert Path</Label>
              <Input value={form.tlsCertPath ?? ''} onChange={(e) => setForm({ ...form, tlsCertPath: e.target.value })} placeholder="/path/to/cert.pem" />
            </div>
            <div className="space-y-1">
              <Label>TLS Key Path</Label>
              <Input value={form.tlsKeyPath ?? ''} onChange={(e) => setForm({ ...form, tlsKeyPath: e.target.value })} placeholder="/path/to/key.pem" />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1">
              <Label>SMTP Auth Mode</Label>
              <Select
                value={form.authMode}
                onValueChange={(v) => setForm({ ...form, authMode: v as MailSettingsData['authMode'] })}
              >
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">None (localhost capture)</SelectItem>
                  <SelectItem value="accept_any">Accept Any Credentials</SelectItem>
                  <SelectItem value="required">Require Username &amp; Password</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label>Auth Username</Label>
              <Input
                value={form.authUsername ?? ''}
                onChange={(e) => setForm({ ...form, authUsername: e.target.value })}
                placeholder="connect"
                autoComplete="off"
                name="connect_smtp_auth_user"
                data-1p-ignore
              />
            </div>
            <div className="space-y-1">
              <Label>Auth Password {form.hasAuthPassword ? '(stored encrypted)' : ''}</Label>
              <Input
                type="password"
                value={authPassword}
                onChange={(e) => setAuthPassword(e.target.value)}
                placeholder={form.hasAuthPassword ? 'Leave blank to keep' : 'Set password'}
                autoComplete="new-password"
                name="connect_smtp_auth_pass"
                data-1p-ignore
              />
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-sm flex items-center gap-2">
            Optional External SMTP Relay / Release
          </CardTitle>
          <CardDescription>
            Disabled by default. Allows manually forwarding an individual captured email to an explicitly allowlisted address.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-xs">
          <div className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-2.5 text-amber-700 dark:text-amber-300">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>Connect never automatically forwards captured development emails. Relay passwords are encrypted at rest with Connect&apos;s master key.</span>
          </div>
          <div className="flex gap-6">
            <label className="inline-flex items-center gap-2">
              <input type="checkbox" checked={form.relayEnabled} onChange={(e) => setForm({ ...form, relayEnabled: e.target.checked })} />
              Enable explicit SMTP relay
            </label>
            <label className="inline-flex items-center gap-2">
              <input type="checkbox" checked={form.relaySecure} onChange={(e) => setForm({ ...form, relaySecure: e.target.checked })} />
              Use TLS/SSL
            </label>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label>Relay Host</Label>
              <Input value={form.relayHost ?? ''} onChange={(e) => setForm({ ...form, relayHost: e.target.value })} placeholder="smtp.provider.com" />
            </div>
            <div className="space-y-1">
              <Label>Relay Port</Label>
              <Input type="number" value={form.relayPort} onChange={(e) => setForm({ ...form, relayPort: Number(e.target.value) || 587 })} />
            </div>
            <div className="space-y-1">
              <Label>Relay Username</Label>
              <Input
                value={form.relayUsername ?? ''}
                onChange={(e) => setForm({ ...form, relayUsername: e.target.value })}
                autoComplete="off"
                name="connect_smtp_relay_user"
                data-1p-ignore
              />
            </div>
            <div className="space-y-1">
              <Label>Relay Password {form.hasRelayPassword ? '(stored encrypted)' : ''}</Label>
              <Input
                type="password"
                value={relayPassword}
                onChange={(e) => setRelayPassword(e.target.value)}
                placeholder={form.hasRelayPassword ? 'Leave blank to keep' : 'Set password'}
                autoComplete="new-password"
                name="connect_smtp_relay_pass"
                data-1p-ignore
              />
            </div>
          </div>
          <div className="space-y-1">
            <Label>Allowed Relay Recipient Emails (one per line)</Label>
            <textarea
              rows={3}
              value={allowlistText}
              onChange={(e) => setAllowlistText(e.target.value)}
              placeholder="qa@yourcompany.com"
              className="w-full rounded-md border border-border bg-background p-2 font-mono text-xs"
            />
          </div>
        </CardContent>
      </Card>

      <div className="flex justify-end">
        <Button loading={saving} onClick={() => void handleSave()}>
          <Save className="h-4 w-4" /> Save Mail Settings
        </Button>
      </div>
    </div>
  );
}
