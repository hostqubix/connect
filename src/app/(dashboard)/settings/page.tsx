'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Download, KeyRound, Lock, RotateCcw, ShieldCheck, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '@/lib/api-client';
import { formatRelativeTime } from '@/lib/utils';
import { useTheme } from '@/components/providers';
import { useGlobalProgress } from '@/components/shared/top-progress-bar';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Label } from '@/components/ui/input';
import { StatusBadge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';

function readCsrfCookie(): string {
  const part = document.cookie
    .split(';')
    .map((p) => p.trim())
    .find((p) => p.startsWith('hqx_csrf='));
  return part ? decodeURIComponent(part.slice('hqx_csrf='.length)) : '';
}

interface KeyOverview {
  initialized: boolean;
  keyId: string | null;
  source: string;
  createdAt: string | null;
  lastBackedUpAt: string | null;
  backupCount: number;
  hasEncryptedData: boolean;
}

export default function SettingsPage() {
  const router = useRouter();
  const progress = useGlobalProgress();
  const qc = useQueryClient();
  const { theme, setTheme } = useTheme();

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');

  // Encryption key export / restore state
  const [keyAdminPassword, setKeyAdminPassword] = useState('');
  const [backupPassphrase, setBackupPassphrase] = useState('');
  const [restoreFileContent, setRestoreFileContent] = useState('');
  const [restorePassphrase, setRestorePassphrase] = useState('');
  const [exportingMode, setExportingMode] = useState<'raw' | 'encrypted' | null>(null);

  // Factory reset state
  const [resetPassword, setResetPassword] = useState('');
  const [resetAck, setResetAck] = useState(false);
  const [resetPhrase, setResetPhrase] = useState('');
  const [includeBinaries, setIncludeBinaries] = useState(false);
  const [includeBackups, setIncludeBackups] = useState(false);

  // 2FA state
  const [twoFactorPassword, setTwoFactorPassword] = useState('');
  const [twoFactorCode, setTwoFactorCode] = useState('');
  const [totpQr, setTotpQr] = useState<string | null>(null);
  const [totpSecret, setTotpSecret] = useState<string | null>(null);
  const [newRecoveryCodes, setNewRecoveryCodes] = useState<string[] | null>(null);

  const { data: twoFactorStatus, isLoading: twoFactorLoading } = useQuery({
    queryKey: ['auth-2fa'],
    queryFn: () =>
      apiFetch<{ enabled: boolean; verifiedAt: string | null; pendingSetup: boolean }>('/api/auth/2fa'),
  });

  const begin2fa = useMutation({
    mutationFn: () =>
      apiFetch<{ secret: string; qrDataUrl: string }>('/api/auth/2fa', {
        method: 'POST',
        body: JSON.stringify({ action: 'begin_setup', password: twoFactorPassword }),
      }),
    onSuccess: (res) => {
      setTotpQr(res.qrDataUrl);
      setTotpSecret(res.secret);
      setTwoFactorPassword('');
      toast.info('Scan the QR code with your authenticator app, then enter the 6-digit code.');
    },
    onError: (err) => toast.error((err as Error).message),
  });

  const confirm2fa = useMutation({
    mutationFn: () =>
      apiFetch<{ enabled: boolean; recoveryCodes: string[] }>('/api/auth/2fa', {
        method: 'POST',
        body: JSON.stringify({ action: 'confirm_enable', code: twoFactorCode }),
      }),
    onSuccess: (res) => {
      setTotpQr(null);
      setTotpSecret(null);
      setTwoFactorCode('');
      setNewRecoveryCodes(res.recoveryCodes);
      toast.success('Two-factor authentication enabled. Save your recovery codes.');
      void qc.invalidateQueries({ queryKey: ['auth-2fa'] });
    },
    onError: (err) => toast.error((err as Error).message),
  });

  const disable2fa = useMutation({
    mutationFn: () =>
      apiFetch('/api/auth/2fa', {
        method: 'POST',
        body: JSON.stringify({ action: 'disable', password: twoFactorPassword }),
      }),
    onSuccess: () => {
      setTwoFactorPassword('');
      setNewRecoveryCodes(null);
      toast.success('Two-factor authentication disabled.');
      void qc.invalidateQueries({ queryKey: ['auth-2fa'] });
    },
    onError: (err) => toast.error((err as Error).message),
  });

  const regenRecovery = useMutation({
    mutationFn: () =>
      apiFetch<{ recoveryCodes: string[] }>('/api/auth/2fa', {
        method: 'POST',
        body: JSON.stringify({ action: 'regenerate_recovery', password: twoFactorPassword }),
      }),
    onSuccess: (res) => {
      setTwoFactorPassword('');
      setNewRecoveryCodes(res.recoveryCodes);
      toast.success('Generated new single-use recovery codes.');
    },
    onError: (err) => toast.error((err as Error).message),
  });

  const { data: sessionsData, isLoading: sessionsLoading } = useQuery({
    queryKey: ['auth-sessions'],
    queryFn: () =>
      apiFetch<{
        currentSessionId: string;
        sessions: Array<{
          id: string;
          ipAddress: string | null;
          userAgent: string | null;
          rememberMe: boolean;
          createdAt: string;
        }>;
      }>('/api/auth/sessions'),
  });

  const { data: keyOverview, isLoading: keyLoading } = useQuery({
    queryKey: ['encryption-key-overview'],
    queryFn: () => apiFetch<KeyOverview>('/api/security/encryption-keys'),
  });

  const changePassword = useMutation({
    mutationFn: () =>
      apiFetch('/api/auth/password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      }),
    onSuccess: () => {
      toast.success('Password changed. Other sessions have been revoked.');
      setCurrentPassword('');
      setNewPassword('');
    },
    onError: (err) => toast.error((err as Error).message),
  });

  const revoke = useMutation({
    mutationFn: (sessionId: string) =>
      apiFetch('/api/auth/sessions', { method: 'DELETE', body: JSON.stringify({ sessionId }) }),
    onSuccess: () => {
      toast.success('Session revoked.');
      void qc.invalidateQueries({ queryKey: ['auth-sessions'] });
    },
    onError: (err) => toast.error((err as Error).message),
  });

  const handleExportKey = async (mode: 'export_recovery' | 'export_encrypted_backup') => {
    if (!keyAdminPassword) {
      toast.error('Enter your administrator password first.');
      return;
    }
    if (mode === 'export_encrypted_backup' && backupPassphrase.length < 12) {
      toast.error('Backup passphrase must be at least 12 characters.');
      return;
    }
    setExportingMode(mode === 'export_recovery' ? 'raw' : 'encrypted');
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
          password: keyAdminPassword,
          ...(mode === 'export_encrypted_backup' ? { passphrase: backupPassphrase } : {}),
        }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
        throw new Error(err?.error?.message || 'Export failed.');
      }
      const disp = res.headers.get('Content-Disposition') || '';
      const match = disp.match(/filename="([^"]+)"/);
      const filename = match?.[1] || 'connect-recovery-key.json';
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success(`Downloaded ${filename}`);
      setKeyAdminPassword('');
      void qc.invalidateQueries({ queryKey: ['encryption-key-overview'] });
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setExportingMode(null);
    }
  };

  const restoreKey = useMutation({
    mutationFn: () =>
      apiFetch<{ keyId: string; verifiedExistingSecrets: boolean }>('/api/security/encryption-keys', {
        method: 'POST',
        body: JSON.stringify({
          action: 'restore_key',
          password: keyAdminPassword,
          fileContent: restoreFileContent,
          passphrase: restorePassphrase || undefined,
        }),
      }),
    onSuccess: (res) => {
      toast.success(
        `Restored key ${res.keyId}${res.verifiedExistingSecrets ? ' (verified against existing encrypted data).' : '.'}`,
      );
      setRestoreFileContent('');
      setRestorePassphrase('');
      setKeyAdminPassword('');
      void qc.invalidateQueries({ queryKey: ['encryption-key-overview'] });
    },
    onError: (err) => toast.error((err as Error).message),
  });

  const resetApp = useMutation({
    mutationFn: () =>
      apiFetch<{ redirectTo: string }>('/api/system/reset', {
        method: 'POST',
        body: JSON.stringify({
          password: resetPassword,
          acknowledge: resetAck,
          confirmationPhrase: resetPhrase,
          includeBinaries,
          includeBackups,
        }),
      }),
    onSuccess: (res) => {
      toast.success('Connect has been reset to factory defaults.');
      progress.start();
      router.push(res.redirectTo || '/setup');
      router.refresh();
    },
    onError: (err) => toast.error((err as Error).message),
  });

  const handleFilePick = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setRestoreFileContent(text);
    toast.info(`Loaded ${file.name}`);
  };

  return (
    <div className="space-y-6">
      <PageHeader title="Settings" description="Appearance, security, encryption keys, sessions, and system reset." />

      <Card>
        <CardHeader><CardTitle>Appearance</CardTitle></CardHeader>
        <CardContent className="flex gap-2">
          {(['dark', 'light', 'system'] as const).map((t) => (
            <Button key={t} size="sm" variant={theme === t ? 'default' : 'outline'} onClick={() => setTheme(t)}>
              {t}
            </Button>
          ))}
        </CardContent>
      </Card>

      {/* Security → Encryption Keys */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <KeyRound className="h-4 w-4" /> Security → Encryption Keys
          </CardTitle>
          <CardDescription>
            Export or restore your AES-256-GCM master key. Administrator password confirmation is required; plaintext keys are never returned in ordinary API responses or logs.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4 text-xs">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-md border border-border p-3">
            {keyLoading ? (
              [0, 1, 2, 3].map((i) => (
                <div key={i} className="space-y-1.5">
                  <Skeleton className="h-3 w-20" />
                  <Skeleton className="h-4 w-24" />
                </div>
              ))
            ) : (
              <>
                <div>
                  <p className="text-muted-foreground">Key Identifier</p>
                  <p className="font-mono font-medium mt-0.5">{keyOverview?.keyId || '—'}</p>
                </div>
                <div>
                  <p className="text-muted-foreground">Created</p>
                  <p className="mt-0.5">{formatRelativeTime(keyOverview?.createdAt)}</p>
                </div>
                <div>
                  <p className="text-muted-foreground">Storage Source</p>
                  <p className="font-mono mt-0.5">{keyOverview?.source || '—'}</p>
                </div>
                <div>
                  <p className="text-muted-foreground">Backup Status</p>
                  <p className="mt-0.5">
                    {keyOverview?.lastBackedUpAt ? (
                      <StatusBadge status="verified" />
                    ) : (
                      <StatusBadge status="warning" />
                    )}
                  </p>
                </div>
              </>
            )}
          </div>

          <div className="max-w-sm space-y-1.5">
            <Label htmlFor="keyAdminPassword">Administrator Password (required for export/restore)</Label>
            <Input
              id="keyAdminPassword"
              type="password"
              value={keyAdminPassword}
              onChange={(e) => setKeyAdminPassword(e.target.value)}
            />
          </div>

          <div className="flex flex-wrap gap-2 items-center">
            <Button
              variant="outline"
              size="sm"
              loading={exportingMode === 'raw'}
              loadingText="Exporting…"
              onClick={() => handleExportKey('export_recovery')}
            >
              <Download className="h-3.5 w-3.5" /> Download Recovery Key
            </Button>
          </div>

          <div className="border-t border-border pt-3 flex flex-col sm:flex-row gap-2 max-w-lg">
            <Input
              type="password"
              placeholder="Backup passphrase (12+ chars)"
              value={backupPassphrase}
              onChange={(e) => setBackupPassphrase(e.target.value)}
              className="text-xs"
            />
            <Button
              variant="secondary"
              size="sm"
              loading={exportingMode === 'encrypted'}
              loadingText="Encrypting…"
              onClick={() => handleExportKey('export_encrypted_backup')}
            >
              <Lock className="h-3.5 w-3.5" /> Download Encrypted Backup
            </Button>
          </div>

          <div className="border-t border-border pt-3 space-y-2 max-w-lg">
            <p className="font-medium">Import &amp; Restore Recovery Key</p>
            <input type="file" accept=".json,application/json" onChange={handleFilePick} className="text-xs" />
            <Input
              type="password"
              placeholder="Passphrase (if encrypted backup)"
              value={restorePassphrase}
              onChange={(e) => setRestorePassphrase(e.target.value)}
              className="text-xs"
            />
            <Button
              variant="outline"
              size="sm"
              loading={restoreKey.isPending}
              loadingText="Verifying & restoring…"
              disabled={!restoreFileContent || !keyAdminPassword}
              onClick={() => restoreKey.mutate()}
            >
              <Upload className="h-3.5 w-3.5" /> Restore Recovery Key
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Password Change */}
      <Card>
        <CardHeader>
          <CardTitle>Change Password</CardTitle>
          <CardDescription>Argon2id hashed. Changing your password revokes all other active sessions.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 max-w-sm">
          <div className="space-y-1">
            <Label>Current Password</Label>
            <Input type="password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label>New Password (10+ characters)</Label>
            <Input type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
          </div>
          <Button
            loading={changePassword.isPending}
            loadingText="Updating…"
            onClick={() => changePassword.mutate()}
            disabled={!currentPassword || newPassword.length < 10}
          >
            Update Password
          </Button>
        </CardContent>
      </Card>

      {/* Two-Factor Authentication (TOTP) */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-primary" /> Two-Factor Authentication (TOTP)
          </CardTitle>
          <CardDescription>
            Protect local sign-in with an RFC 6238 authenticator app and single-use recovery codes.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4 text-xs max-w-lg">
          {twoFactorLoading ? (
            <Skeleton className="h-8 w-36" />
          ) : (
            <div className="flex items-center gap-2">
              <span className="text-muted-foreground">Status:</span>
              <StatusBadge status={twoFactorStatus?.enabled ? 'active' : 'inactive'} />
            </div>
          )}

          {!twoFactorStatus?.enabled && !totpQr && (
            <div className="space-y-2">
              <Label htmlFor="tfaPassword">Current Password</Label>
              <Input
                id="tfaPassword"
                type="password"
                value={twoFactorPassword}
                onChange={(e) => setTwoFactorPassword(e.target.value)}
                placeholder="Confirm password to begin setup"
              />
              <Button
                size="sm"
                loading={begin2fa.isPending}
                loadingText="Preparing…"
                disabled={!twoFactorPassword}
                onClick={() => begin2fa.mutate()}
              >
                Enable Two-Factor Auth
              </Button>
            </div>
          )}

          {totpQr && (
            <div className="space-y-3 rounded-md border border-border p-4">
              <div className="w-fit rounded-md border border-border bg-white p-2">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={totpQr} alt="TOTP QR code" className="h-36 w-36" />
              </div>
              {totpSecret && (
                <p className="font-mono text-[11px] break-all">
                  Manual key: <span className="font-semibold">{totpSecret}</span>
                </p>
              )}
              <div className="flex gap-2">
                <Input
                  placeholder="6-digit code"
                  value={twoFactorCode}
                  onChange={(e) => setTwoFactorCode(e.target.value)}
                  className="font-mono w-36"
                  maxLength={6}
                />
                <Button
                  size="sm"
                  loading={confirm2fa.isPending}
                  loadingText="Verifying…"
                  disabled={twoFactorCode.trim().length < 6}
                  onClick={() => confirm2fa.mutate()}
                >
                  Verify &amp; Activate
                </Button>
              </div>
            </div>
          )}

          {twoFactorStatus?.enabled && (
            <div className="space-y-2">
              <Label htmlFor="tfaManagePassword">Current Password</Label>
              <Input
                id="tfaManagePassword"
                type="password"
                value={twoFactorPassword}
                onChange={(e) => setTwoFactorPassword(e.target.value)}
                placeholder="Required to regenerate codes or disable"
              />
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  loading={regenRecovery.isPending}
                  loadingText="Generating…"
                  disabled={!twoFactorPassword}
                  onClick={() => regenRecovery.mutate()}
                >
                  Regenerate Recovery Codes
                </Button>
                <Button
                  size="sm"
                  variant="destructive"
                  loading={disable2fa.isPending}
                  loadingText="Disabling…"
                  disabled={!twoFactorPassword}
                  onClick={() => disable2fa.mutate()}
                >
                  Disable 2FA
                </Button>
              </div>
            </div>
          )}

          {newRecoveryCodes && (
            <div className="rounded-md border border-amber-500/40 bg-amber-500/5 p-3 space-y-2">
              <p className="font-medium text-amber-600 dark:text-amber-400">
                Save these single-use recovery codes now — they will not be shown again:
              </p>
              <div className="grid grid-cols-2 gap-1 font-mono text-[11px]">
                {newRecoveryCodes.map((code) => (
                  <div key={code}>{code}</div>
                ))}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Active Sessions */}
      <Card>
        <CardHeader><CardTitle>Active Sessions</CardTitle></CardHeader>
        <CardContent className="divide-y divide-border text-xs">
          {sessionsLoading ? (
            <div className="space-y-2.5 py-1">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : sessionsData?.sessions.map((s) => (
            <div key={s.id} className="flex items-center justify-between py-2.5 gap-3">
              <div className="min-w-0">
                <p className="font-mono text-[11px] flex items-center gap-2">
                  {s.ipAddress || '127.0.0.1'}
                  {s.id === sessionsData.currentSessionId && <StatusBadge status="active" />}
                </p>
                <p className="text-[11px] text-muted-foreground truncate">
                  {s.userAgent || 'Browser'} · {formatRelativeTime(s.createdAt)}
                </p>
              </div>
              {s.id !== sessionsData.currentSessionId && (
                <Button
                  size="sm"
                  variant="outline"
                  loading={revoke.isPending}
                  loadingText="Revoking…"
                  onClick={() => revoke.mutate(s.id)}
                >
                  Revoke
                </Button>
              )}
            </div>
          ))}
        </CardContent>
      </Card>

      {/* System → Reset Application */}
      <Card className="border-destructive/40">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-destructive">
            <AlertTriangle className="h-4 w-4" /> System → Reset Application
          </CardTitle>
          <CardDescription>
            Factory resets local Connect data (accounts, database, credentials, encryption keys, logs, jobs, settings) and returns to the setup wizard. Download your recovery key and create a backup first. Remote Cloudflare resources and your project source code are NEVER deleted.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-xs max-w-md">
          <div className="space-y-1.5">
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={includeBinaries} onChange={(e) => setIncludeBinaries(e.target.checked)} />
              Also remove app-downloaded cloudflared binaries
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={includeBackups} onChange={(e) => setIncludeBackups(e.target.checked)} />
              Also remove stored local backups
            </label>
          </div>
          <div className="space-y-1">
            <Label htmlFor="resetPassword">Administrator Password</Label>
            <Input
              id="resetPassword"
              type="password"
              value={resetPassword}
              onChange={(e) => setResetPassword(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="resetPhrase">Type RESET CONNECT to confirm</Label>
            <Input
              id="resetPhrase"
              placeholder="RESET CONNECT"
              className="font-mono"
              value={resetPhrase}
              onChange={(e) => setResetPhrase(e.target.value)}
            />
          </div>
          <label className="flex items-center gap-2 text-muted-foreground">
            <input type="checkbox" checked={resetAck} onChange={(e) => setResetAck(e.target.checked)} />
            I understand this permanently deletes all local Connect data.
          </label>
          <Button
            variant="destructive"
            loading={resetApp.isPending}
            loadingText="Resetting Connect…"
            disabled={!resetPassword || !resetAck || resetPhrase.trim() !== 'RESET CONNECT'}
            onClick={() => resetApp.mutate()}
          >
            <RotateCcw className="h-3.5 w-3.5" /> Reset Application
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
