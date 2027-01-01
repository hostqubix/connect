'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { CheckCircle2, Download, KeyRound, Lock, ShieldCheck, Server, UserPlus } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '@/lib/api-client';
import { formatBytes } from '@/lib/utils';
import { ConnectLogo } from '@/components/shared/connect-logo';
import { useGlobalProgress } from '@/components/shared/top-progress-bar';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Label } from '@/components/ui/input';
import { StatusBadge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

interface SetupStatusData {
  appName: string;
  version: string;
  completed: boolean;
  dataDir: string;
  system: {
    osName: string;
    osRelease: string;
    arch: string;
    nodeVersion: string;
    totalMemoryBytes: number;
    freeMemoryBytes: number;
    diskFreeBytes: number | null;
    hasPm2Binary: boolean;
    hasHomebrew: boolean;
    hasWinget: boolean;
    serviceManager: string;
    isElevated: boolean;
  };
  cloudflared: {
    installed: boolean;
    version: string | null;
    executablePath: string | null;
    installMethod: string;
  };
  encryption: {
    initialized: boolean;
    keyId: string | null;
    source: string;
  };
}

const STEPS = [
  'Welcome',
  'Administrator',
  'Preferences',
  'Encryption',
  'System Checks',
  'Complete',
];

function readCsrfCookie(): string {
  const part = document.cookie
    .split(';')
    .map((p) => p.trim())
    .find((p) => p.startsWith('hqx_csrf='));
  return part ? decodeURIComponent(part.slice('hqx_csrf='.length)) : '';
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export default function SetupPage() {
  const router = useRouter();
  const progress = useGlobalProgress();
  const [status, setStatus] = useState<SetupStatusData | null>(null);
  const [step, setStep] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [keyMeta, setKeyMeta] = useState<{ keyId: string; source: string } | null>(null);
  const [downloadingRaw, setDownloadingRaw] = useState(false);
  const [downloadingEnc, setDownloadingEnc] = useState(false);
  const [backupPassphrase, setBackupPassphrase] = useState('');

  const [form, setForm] = useState({
    fullName: '',
    email: '',
    password: '',
    confirmPassword: '',
    appName: 'Connect',
    timezone: 'UTC',
    theme: 'dark' as 'dark' | 'light' | 'system',
    dashboardPort: 3080,
    logRetentionDays: 30,
    autoStart: false,
    defaultMonitoringIntervalSeconds: 60,
  });

  useEffect(() => {
    apiFetch<SetupStatusData>('/api/setup/status')
      .then((data) => {
        if (data.completed) {
          router.replace('/login');
          return;
        }
        setStatus(data);
        const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
        if (tz) setForm((f) => ({ ...f, timezone: tz }));
      })
      .catch((err) => toast.error((err as Error).message));
  }, [router]);

  const handleComplete = async () => {
    setSubmitting(true);
    try {
      const res = await apiFetch<{
        recoveryCodes: string[];
        encryptionKeyId: string;
        encryptionKeySource: string;
      }>('/api/setup/complete', {
        method: 'POST',
        body: JSON.stringify(form),
      });
      setRecoveryCodes(res.recoveryCodes);
      setKeyMeta({ keyId: res.encryptionKeyId, source: res.encryptionKeySource });
      toast.success('Connect initialized successfully.');
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleDownloadKey = async (mode: 'export_recovery' | 'export_encrypted_backup') => {
    if (mode === 'export_encrypted_backup' && backupPassphrase.length < 12) {
      toast.error('Enter a backup passphrase of at least 12 characters.');
      return;
    }
    const setLoading = mode === 'export_recovery' ? setDownloadingRaw : setDownloadingEnc;
    setLoading(true);
    try {
      const res = await fetch('/api/security/encryption-keys', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          'x-hqx-csrf-token': readCsrfCookie(),
        },
        body: JSON.stringify({
          action: mode,
          password: form.password,
          ...(mode === 'export_encrypted_backup' ? { passphrase: backupPassphrase } : {}),
        }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
        throw new Error(err?.error?.message || 'Failed to download encryption key.');
      }
      const disp = res.headers.get('Content-Disposition') || '';
      const match = disp.match(/filename="([^"]+)"/);
      const filename = match?.[1] || `connect-key-${mode}.json`;
      const blob = await res.blob();
      triggerDownload(blob, filename);
      toast.success(`Downloaded ${filename}`);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const handleDownloadAccountCodes = () => {
    if (!recoveryCodes) return;
    const text = [
      'Connect — Single-Use Account Recovery Codes',
      `Account: ${form.email}`,
      `Generated: ${new Date().toISOString()}`,
      '',
      ...recoveryCodes,
      '',
      'Store these codes offline. Each code can only be used once.',
    ].join('\n');
    triggerDownload(
      new Blob([text], { type: 'text/plain;charset=utf-8' }),
      'connect-account-recovery-codes.txt',
    );
    toast.success('Account recovery codes downloaded.');
  };

  if (!status) {
    return (
      <div className="flex min-h-screen items-center justify-center p-6">
        <p className="text-sm text-muted-foreground">Checking system status…</p>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-background p-6">
      <div className="w-full max-w-2xl">
        <div className="mb-6 flex items-center gap-3">
          <ConnectLogo size={38} />
          <div>
            <h1 className="text-xl font-semibold tracking-tight">Connect Setup</h1>
            <p className="text-xs text-muted-foreground">
              First-time local initialization — v{status.version}
            </p>
          </div>
        </div>

        <div className="mb-6 grid grid-cols-6 gap-1.5">
          {STEPS.map((label, idx) => (
            <div key={label} className="space-y-1">
              <div className={`h-1 rounded-full ${idx <= step ? 'bg-primary' : 'bg-muted'}`} />
              <p className={`text-[10px] truncate ${idx === step ? 'text-foreground font-medium' : 'text-muted-foreground'}`}>
                {idx + 1}. {label}
              </p>
            </div>
          ))}
        </div>

        <Card>
          {recoveryCodes ? (
            <>
              <CardHeader>
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="h-5 w-5 text-emerald-500" />
                  <CardTitle>Setup Complete</CardTitle>
                </div>
                <CardDescription>
                  Save your single-use account recovery codes and download your encryption recovery key. Keep them strictly private and offline.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-5">
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-medium">Account Recovery Codes (shown once)</p>
                    <Button variant="outline" size="sm" onClick={handleDownloadAccountCodes}>
                      <Download className="h-3.5 w-3.5" /> Download Codes
                    </Button>
                  </div>
                  <div className="grid grid-cols-2 gap-2 rounded-md border border-border bg-muted/50 p-4 font-mono text-xs">
                    {recoveryCodes.map((code) => (
                      <div key={code} className="text-center py-1">{code}</div>
                    ))}
                  </div>
                </div>

                <div className="rounded-md border border-border p-4 space-y-3 text-xs">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="font-medium flex items-center gap-1.5">
                        <KeyRound className="h-3.5 w-3.5" /> Encryption Master Key Backup
                      </p>
                      <p className="text-[11px] text-muted-foreground mt-0.5">
                        Key ID: <span className="font-mono">{keyMeta?.keyId}</span> · Needed to recover encrypted Cloudflare tokens &amp; payloads.
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      loading={downloadingRaw}
                      loadingText="Downloading…"
                      onClick={() => handleDownloadKey('export_recovery')}
                    >
                      <Download className="h-3.5 w-3.5" /> Download Recovery Key
                    </Button>
                  </div>
                  <div className="pt-2 border-t border-border flex flex-col sm:flex-row gap-2">
                    <Input
                      type="password"
                      placeholder="Passphrase (12+ chars) for encrypted backup"
                      value={backupPassphrase}
                      onChange={(e) => setBackupPassphrase(e.target.value)}
                      className="text-xs flex-1"
                    />
                    <Button
                      variant="secondary"
                      size="sm"
                      loading={downloadingEnc}
                      loadingText="Encrypting…"
                      onClick={() => handleDownloadKey('export_encrypted_backup')}
                    >
                      <Lock className="h-3.5 w-3.5" /> Encrypted Key Backup
                    </Button>
                  </div>
                </div>

                <Button
                  className="w-full"
                  onClick={() => {
                    progress.start();
                    router.push('/');
                  }}
                >
                  Open Dashboard
                </Button>
              </CardContent>
            </>
          ) : step === 0 ? (
            <>
              <CardHeader>
                <CardTitle>Welcome to Connect</CardTitle>
                <CardDescription>
                  Local-first project manager, Cloudflare Tunnel dashboard, health monitor, and HTTP traffic inspector.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                <div className="grid grid-cols-2 gap-3 rounded-md border border-border p-3">
                  <div>
                    <p className="text-muted-foreground">Operating System</p>
                    <p className="font-medium mt-0.5">{status.system.osName} ({status.system.arch})</p>
                  </div>
                  <div>
                    <p className="text-muted-foreground">Node.js Runtime</p>
                    <p className="font-medium mt-0.5 font-mono">{status.system.nodeVersion}</p>
                  </div>
                  <div>
                    <p className="text-muted-foreground">Memory (Free / Total)</p>
                    <p className="font-medium mt-0.5">
                      {formatBytes(status.system.freeMemoryBytes)} / {formatBytes(status.system.totalMemoryBytes)}
                    </p>
                  </div>
                  <div>
                    <p className="text-muted-foreground">Available Disk</p>
                    <p className="font-medium mt-0.5">{formatBytes(status.system.diskFreeBytes)}</p>
                  </div>
                  <div className="col-span-2">
                    <p className="text-muted-foreground">Application Data Directory</p>
                    <p className="font-mono text-[11px] mt-0.5 break-all">{status.dataDir}</p>
                  </div>
                </div>
                <div className="flex justify-end pt-2">
                  <Button onClick={() => setStep(1)}>Continue</Button>
                </div>
              </CardContent>
            </>
          ) : step === 1 ? (
            <>
              <CardHeader>
                <div className="flex items-center gap-2">
                  <UserPlus className="h-4 w-4" />
                  <CardTitle>Administrator Account</CardTitle>
                </div>
                <CardDescription>
                  Create the owner account. Passwords are hashed using Argon2id. No default credentials exist.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="fullName">Full Name</Label>
                  <Input id="fullName" value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} placeholder="Alex Morgan" />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="email">Email Address</Label>
                  <Input id="email" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="alex@example.com" />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="password">Password (10+ chars)</Label>
                    <Input id="password" type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="confirmPassword">Confirm Password</Label>
                    <Input id="confirmPassword" type="password" value={form.confirmPassword} onChange={(e) => setForm({ ...form, confirmPassword: e.target.value })} />
                  </div>
                </div>
                <div className="flex justify-between pt-2">
                  <Button variant="outline" onClick={() => setStep(0)}>Back</Button>
                  <Button
                    onClick={() => {
                      if (!form.fullName || !form.email || form.password.length < 10) {
                        toast.error('Enter full name, valid email, and a password of at least 10 characters.');
                        return;
                      }
                      if (form.password !== form.confirmPassword) {
                        toast.error('Passwords do not match.');
                        return;
                      }
                      setStep(2);
                    }}
                  >
                    Continue
                  </Button>
                </div>
              </CardContent>
            </>
          ) : step === 2 ? (
            <>
              <CardHeader>
                <CardTitle>Application Preferences</CardTitle>
                <CardDescription>Dashboard binds to localhost (127.0.0.1) by default.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label>Application Name</Label>
                    <Input value={form.appName} onChange={(e) => setForm({ ...form, appName: e.target.value })} />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Time Zone</Label>
                    <Input value={form.timezone} onChange={(e) => setForm({ ...form, timezone: e.target.value })} />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Dashboard Port</Label>
                    <Input type="number" value={form.dashboardPort} onChange={(e) => setForm({ ...form, dashboardPort: Number(e.target.value) })} />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Default Log Retention (days)</Label>
                    <Input type="number" value={form.logRetentionDays} onChange={(e) => setForm({ ...form, logRetentionDays: Number(e.target.value) })} />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Monitoring Interval (seconds)</Label>
                    <Input type="number" value={form.defaultMonitoringIntervalSeconds} onChange={(e) => setForm({ ...form, defaultMonitoringIntervalSeconds: Number(e.target.value) })} />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Theme</Label>
                    <Select value={form.theme} onValueChange={(v) => setForm({ ...form, theme: v as 'dark' | 'light' | 'system' })}>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="dark">Dark</SelectItem>
                        <SelectItem value="light">Light</SelectItem>
                        <SelectItem value="system">System</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                <div className="flex justify-between pt-2">
                  <Button variant="outline" onClick={() => setStep(1)}>Back</Button>
                  <Button onClick={() => setStep(3)}>Continue</Button>
                </div>
              </CardContent>
            </>
          ) : step === 3 ? (
            <>
              <CardHeader>
                <div className="flex items-center gap-2">
                  <KeyRound className="h-4 w-4" />
                  <CardTitle>Encryption Key Setup</CardTitle>
                </div>
                <CardDescription>
                  Sensitive tokens and captured payloads are encrypted with AES-256-GCM using a master key stored outside SQLite. You will be able to download recovery backups right after completing setup.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                <div className="rounded-md border border-border p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">Key Status</span>
                    <StatusBadge status={status.encryption.initialized ? 'active' : 'pending'} />
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">Storage Mechanism</span>
                    <span className="font-mono">
                      {status.system.osName === 'macOS' ? 'macOS Keychain + 0600 key file' : 'OS Credential Store / 0600 key file'}
                    </span>
                  </div>
                </div>
                <div className="flex justify-between pt-2">
                  <Button variant="outline" onClick={() => setStep(2)}>Back</Button>
                  <Button onClick={() => setStep(4)}>Continue</Button>
                </div>
              </CardContent>
            </>
          ) : step === 4 ? (
            <>
              <CardHeader>
                <div className="flex items-center gap-2">
                  <Server className="h-4 w-4" />
                  <CardTitle>System Checks</CardTitle>
                </div>
                <CardDescription>Detected runtime dependencies and capabilities.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-2 text-xs">
                {[
                  { label: 'Node.js Runtime', ok: true, detail: status.system.nodeVersion },
                  {
                    label: 'cloudflared CLI',
                    ok: status.cloudflared.installed,
                    detail: status.cloudflared.installed
                      ? `${status.cloudflared.version} (${status.cloudflared.installMethod})`
                      : 'Not installed (can install later via GUI)',
                  },
                  { label: 'PM2 Supervisor', ok: status.system.hasPm2Binary, detail: status.system.hasPm2Binary ? 'Detected' : 'Local package installed' },
                  { label: 'Native Service Manager', ok: status.system.serviceManager !== 'none', detail: status.system.serviceManager },
                  { label: 'Non-Elevated User', ok: !status.system.isElevated, detail: status.system.isElevated ? 'Running as admin/root' : 'Standard user' },
                ].map((c) => (
                  <div key={c.label} className="flex items-center justify-between rounded-md border border-border px-3 py-2">
                    <div>
                      <p className="font-medium">{c.label}</p>
                      <p className="text-[11px] text-muted-foreground font-mono">{c.detail}</p>
                    </div>
                    <StatusBadge status={c.ok ? 'pass' : 'warn'} />
                  </div>
                ))}
                <div className="flex justify-between pt-3">
                  <Button variant="outline" onClick={() => setStep(3)}>Back</Button>
                  <Button onClick={() => setStep(5)}>Continue</Button>
                </div>
              </CardContent>
            </>
          ) : (
            <>
              <CardHeader>
                <div className="flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4" />
                  <CardTitle>Ready to Initialize</CardTitle>
                </div>
                <CardDescription>Review your setup details and finalize installation.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3 text-xs">
                <div className="rounded-md border border-border p-3 space-y-1.5">
                  <div className="flex justify-between"><span className="text-muted-foreground">Owner</span><span>{form.fullName} ({form.email})</span></div>
                  <div className="flex justify-between"><span className="text-muted-foreground">Dashboard</span><span className="font-mono">http://127.0.0.1:{form.dashboardPort}</span></div>
                  <div className="flex justify-between"><span className="text-muted-foreground">Time Zone</span><span>{form.timezone}</span></div>
                  <div className="flex justify-between"><span className="text-muted-foreground">Retention</span><span>{form.logRetentionDays} days</span></div>
                </div>
                <div className="flex justify-between pt-2">
                  <Button variant="outline" onClick={() => setStep(4)}>Back</Button>
                  <Button onClick={handleComplete} loading={submitting} loadingText="Initializing Connect…">
                    Complete Setup
                  </Button>
                </div>
              </CardContent>
            </>
          )}
        </Card>
      </div>
    </div>
  );
}
