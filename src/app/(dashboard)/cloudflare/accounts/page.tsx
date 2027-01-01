'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  MoreHorizontal,
  Pencil,
  RefreshCw,
  ShieldCheck,
  Unlink,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '@/lib/api-client';
import { formatRelativeTime } from '@/lib/utils';
import { EmptyState, PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Label } from '@/components/ui/input';
import { Badge, StatusBadge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

// Official Cloudflare API Token template URL pre-selecting permissions used by Connect
const REQUIRED_PERMISSIONS = encodeURIComponent(
  JSON.stringify([
    { key: 'account_settings', type: 'read' },
    { key: 'argotunnel', type: 'edit' },
    { key: 'access', type: 'edit' },
    { key: 'zero_trust', type: 'edit' },
    { key: 'zone', type: 'read' },
    { key: 'dns', type: 'edit' },
  ]),
);
const CLOUDFLARE_CREATE_TOKEN_URL = `https://dash.cloudflare.com/profile/api-tokens?permissionGroupKeys=${REQUIRED_PERMISSIONS}&accountId=*&zoneId=all&name=Connect`;

interface ConnectionCapabilities {
  accountsRead?: boolean;
  zonesRead?: boolean;
  dnsRead?: boolean;
  tunnelsRead?: boolean;
  zeroTrustRoutesRead?: boolean;
  accessRead?: boolean;
  checkedAt?: string;
  warnings?: string[];
}

interface ConnectionItem {
  id: string;
  label: string;
  status: string;
  accountNames: string[];
  accountsCount: number;
  domainsCount: number;
  tunnelsCount: number;
  lastValidatedAt: string | null;
  lastSyncAt: string | null;
  lastError: string | null;
  tokenExpiresAt: string | null;
  detectedCapabilities: ConnectionCapabilities;
}

export default function CloudflareAccountsPage() {
  const qc = useQueryClient();

  const [connectionName, setConnectionName] = useState('Primary Cloudflare');
  const [apiToken, setApiToken] = useState('');
  const [showToken, setShowToken] = useState(false);
  const [connectProgressText, setConnectProgressText] = useState<string | null>(null);
  const [syncingAll, setSyncingAll] = useState(false);

  // Dialog states
  const [permissionsTarget, setPermissionsTarget] = useState<ConnectionItem | null>(null);
  const [renameTarget, setRenameTarget] = useState<ConnectionItem | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [replaceTarget, setReplaceTarget] = useState<ConnectionItem | null>(null);
  const [replaceTokenValue, setReplaceTokenValue] = useState('');
  const [showReplaceToken, setShowReplaceToken] = useState(false);
  const [disconnectTarget, setDisconnectTarget] = useState<ConnectionItem | null>(null);
  const [busyConnId, setBusyConnId] = useState<string | null>(null);

  const { data: connData, isLoading } = useQuery({
    queryKey: ['cf-connections'],
    queryFn: () => apiFetch<{ connections: ConnectionItem[] }>('/api/cloudflare/connections'),
  });

  const connections = connData?.connections ?? [];

  const connectMutation = useMutation({
    mutationFn: async (e: React.FormEvent) => {
      e.preventDefault();
      const cleaned = apiToken.trim();
      if (!cleaned) {
        throw new Error('Paste your Cloudflare API token before connecting.');
      }
      setConnectProgressText('Validating API token & syncing resources…');
      return apiFetch<{ capabilities?: ConnectionCapabilities }>('/api/cloudflare/connections', {
        method: 'POST',
        body: JSON.stringify({
          label: connectionName.trim() || 'Primary Cloudflare',
          apiToken: cleaned,
        }),
      });
    },
    onSuccess: (res) => {
      setApiToken('');
      setShowToken(false);
      setConnectProgressText(null);
      const warns = res.capabilities?.warnings ?? [];
      if (warns.length > 0) {
        toast.warning(`Connected with limited permissions: ${warns[0]}`);
      } else {
        toast.success('Cloudflare account connected and resources synchronized.');
      }
      void qc.invalidateQueries({ queryKey: ['cf-connections'] });
      void qc.invalidateQueries({ queryKey: ['cf-resources'] });
    },
    onError: (err) => {
      setConnectProgressText(null);
      toast.error((err as Error).message);
    },
  });

  const syncOne = useMutation({
    mutationFn: (connectionId: string) => {
      setBusyConnId(connectionId);
      return apiFetch('/api/cloudflare/sync', {
        method: 'POST',
        body: JSON.stringify({ connectionId, scope: 'full' }),
      });
    },
    onSuccess: () => {
      toast.success('Resources synchronized.');
      void qc.invalidateQueries({ queryKey: ['cf-connections'] });
      void qc.invalidateQueries({ queryKey: ['cf-resources'] });
    },
    onError: (err) => toast.error((err as Error).message),
    onSettled: () => setBusyConnId(null),
  });

  const handleSyncAll = async () => {
    setSyncingAll(true);
    try {
      await Promise.all(
        connections.map((c) =>
          apiFetch('/api/cloudflare/sync', {
            method: 'POST',
            body: JSON.stringify({ connectionId: c.id, scope: 'full' }),
          }),
        ),
      );
      toast.success('All Cloudflare accounts synchronized.');
      void qc.invalidateQueries({ queryKey: ['cf-connections'] });
      void qc.invalidateQueries({ queryKey: ['cf-resources'] });
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSyncingAll(false);
    }
  };

  const testConn = useMutation({
    mutationFn: (connectionId: string) => {
      setBusyConnId(connectionId);
      return apiFetch<{ capabilities: ConnectionCapabilities }>('/api/cloudflare/connections', {
        method: 'PATCH',
        body: JSON.stringify({ action: 'test', connectionId }),
      });
    },
    onSuccess: (res) => {
      const warns = res.capabilities?.warnings ?? [];
      if (warns.length > 0) {
        toast.warning(`Token is active, but some permissions are missing: ${warns[0]}`);
      } else {
        toast.success('Connection verified. All required permissions are active.');
      }
      void qc.invalidateQueries({ queryKey: ['cf-connections'] });
    },
    onError: (err) => toast.error((err as Error).message),
    onSettled: () => setBusyConnId(null),
  });

  const renameConn = useMutation({
    mutationFn: () => {
      if (!renameTarget) throw new Error('No connection selected.');
      return apiFetch('/api/cloudflare/connections', {
        method: 'PATCH',
        body: JSON.stringify({
          action: 'rename',
          connectionId: renameTarget.id,
          label: renameValue.trim(),
        }),
      });
    },
    onSuccess: () => {
      toast.success('Connection renamed.');
      setRenameTarget(null);
      void qc.invalidateQueries({ queryKey: ['cf-connections'] });
    },
    onError: (err) => toast.error((err as Error).message),
  });

  const replaceToken = useMutation({
    mutationFn: () => {
      if (!replaceTarget) throw new Error('No connection selected.');
      return apiFetch('/api/cloudflare/connections', {
        method: 'PATCH',
        body: JSON.stringify({
          action: 'replace_token',
          connectionId: replaceTarget.id,
          apiToken: replaceTokenValue.trim(),
        }),
      });
    },
    onSuccess: () => {
      toast.success('API token replaced and resources re-synchronized.');
      setReplaceTarget(null);
      setReplaceTokenValue('');
      setShowReplaceToken(false);
      void qc.invalidateQueries({ queryKey: ['cf-connections'] });
      void qc.invalidateQueries({ queryKey: ['cf-resources'] });
    },
    onError: (err) => toast.error((err as Error).message),
  });

  const disconnectConn = useMutation({
    mutationFn: () => {
      if (!disconnectTarget) throw new Error('No connection selected.');
      return apiFetch('/api/cloudflare/connections', {
        method: 'DELETE',
        body: JSON.stringify({ connectionId: disconnectTarget.id }),
      });
    },
    onSuccess: () => {
      toast.success('Account disconnected locally. Remote Cloudflare resources were not modified.');
      setDisconnectTarget(null);
      void qc.invalidateQueries({ queryKey: ['cf-connections'] });
      void qc.invalidateQueries({ queryKey: ['cf-resources'] });
    },
    onError: (err) => toast.error((err as Error).message),
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Cloudflare Accounts"
        description="Connect your Cloudflare account to manage domains, DNS records, tunnels, and connectors."
        actions={
          <Button asChild>
            <a href={CLOUDFLARE_CREATE_TOKEN_URL} target="_blank" rel="noopener noreferrer">
              <Cloud className="h-4 w-4" />
              Connect with Cloudflare
              <ExternalLink className="h-3.5 w-3.5 opacity-80" />
            </a>
          </Button>
        }
      />

      {/* Single API Token Connection Form */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-primary" />
            Connect with API Token
          </CardTitle>
          <CardDescription>
            Generate an API token in Cloudflare and paste it below to connect your account.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={(e) => connectMutation.mutate(e)} className="grid grid-cols-1 gap-4 md:grid-cols-12 md:items-end">
            <div className="space-y-1.5 md:col-span-4">
              <Label htmlFor="cf-conn-name">Connection name</Label>
              <Input
                id="cf-conn-name"
                value={connectionName}
                onChange={(e) => setConnectionName(e.target.value)}
                placeholder="Primary Cloudflare"
              />
            </div>

            <div className="space-y-1.5 md:col-span-5">
              <Label htmlFor="cf-api-token">Cloudflare API token</Label>
              <div className="relative">
                <Input
                  id="cf-api-token"
                  type={showToken ? 'text' : 'password'}
                  autoComplete="off"
                  spellCheck={false}
                  value={apiToken}
                  onChange={(e) => setApiToken(e.target.value)}
                  placeholder="Paste API token from Cloudflare"
                  className="pr-10 font-mono text-xs"
                />
                <button
                  type="button"
                  onClick={() => setShowToken((v) => !v)}
                  aria-label={showToken ? 'Hide API token' : 'Show API token'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                >
                  {showToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <div className="md:col-span-3">
              <Button
                type="submit"
                loading={connectMutation.isPending}
                loadingText={connectProgressText || 'Connecting…'}
                disabled={!apiToken.trim()}
                className="w-full"
              >
                Validate &amp; Connect
              </Button>
            </div>
          </form>
          <p className="mt-3 text-[11px] text-muted-foreground">
            Tokens are encrypted with AES-256-GCM before storage and never written to browser storage or logs. Accounts, zones, DNS records, and tunnels are discovered automatically.
          </p>
        </CardContent>
      </Card>

      {/* Connected Accounts */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-3">
          <div>
            <CardTitle>Connected Accounts</CardTitle>
            <CardDescription>
              {connections.length === 0
                ? 'No Cloudflare accounts connected yet.'
                : `${connections.length} connected account${connections.length === 1 ? '' : 's'}`}
            </CardDescription>
          </div>
          {connections.length > 1 && (
            <Button
              size="sm"
              variant="outline"
              loading={syncingAll}
              loadingText="Synchronizing…"
              onClick={handleSyncAll}
            >
              <RefreshCw className="h-3.5 w-3.5" /> Sync All
            </Button>
          )}
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="space-y-3">
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-16 w-full" />
            </div>
          ) : connections.length === 0 ? (
            <EmptyState
              icon={<Cloud className="h-5 w-5" />}
              title="No Cloudflare account connected"
              description="Click Connect with Cloudflare above to generate a token, then paste it into the form to discover your domains and tunnels automatically."
            />
          ) : (
            <div className="divide-y divide-border">
              {connections.map((c) => {
                const caps = c.detectedCapabilities || {};
                const coreOk = Boolean(caps.zonesRead && caps.dnsRead && caps.tunnelsRead);
                const warns = caps.warnings ?? [];
                const isBusy = busyConnId === c.id;

                return (
                  <div key={c.id} className="py-4 first:pt-0 last:pb-0 space-y-2.5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold">{c.label}</span>
                          <StatusBadge status={c.status} />
                          <Badge variant={coreOk ? 'success' : 'warning'}>
                            {coreOk ? 'Full core access' : 'Permissions limited'}
                          </Badge>
                        </div>
                        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                          <span>
                            Account:{' '}
                            <span className="text-foreground">
                              {c.accountNames.length > 0 ? c.accountNames.join(', ') : 'Pending sync'}
                            </span>
                          </span>
                          <span>Domains: <span className="text-foreground font-mono">{c.domainsCount}</span></span>
                          <span>Tunnels: <span className="text-foreground font-mono">{c.tunnelsCount}</span></span>
                          <span>Last sync: <span className="text-foreground">{formatRelativeTime(c.lastSyncAt)}</span></span>
                          {c.tokenExpiresAt && (
                            <span>Expires: <span className="text-foreground">{new Date(c.tokenExpiresAt).toLocaleDateString()}</span></span>
                          )}
                        </div>
                      </div>

                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon"
                            loading={isBusy}
                            aria-label={`Actions for ${c.label}`}
                          >
                            <MoreHorizontal className="h-4 w-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onSelect={() => syncOne.mutate(c.id)}>
                            <RefreshCw className="h-3.5 w-3.5" /> Synchronize
                          </DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => testConn.mutate(c.id)}>
                            <ShieldCheck className="h-3.5 w-3.5" /> Test Connection
                          </DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => setPermissionsTarget(c)}>
                            <CheckCircle2 className="h-3.5 w-3.5" /> View Permissions
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            onSelect={() => {
                              setRenameTarget(c);
                              setRenameValue(c.label);
                            }}
                          >
                            <Pencil className="h-3.5 w-3.5" /> Rename Connection
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onSelect={() => {
                              setReplaceTarget(c);
                              setReplaceTokenValue('');
                              setShowReplaceToken(false);
                            }}
                          >
                            <KeyRound className="h-3.5 w-3.5" /> Replace API Token
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            className="text-destructive focus:text-destructive"
                            onSelect={() => setDisconnectTarget(c)}
                          >
                            <Unlink className="h-3.5 w-3.5" /> Disconnect
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>

                    {warns.length > 0 && (
                      <div className="rounded-md border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-[11px] text-amber-600 dark:text-amber-400">
                        <p className="flex items-start gap-1.5">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                          <span>{warns[0]}</span>
                        </p>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* View Permissions Dialog */}
      <Dialog open={Boolean(permissionsTarget)} onOpenChange={(open) => !open && setPermissionsTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Permissions — {permissionsTarget?.label}</DialogTitle>
            <DialogDescription>
              Detected via non-destructive Cloudflare API checks.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 text-xs">
            {[
              { label: 'Accounts (Account Settings Read)', ok: permissionsTarget?.detectedCapabilities.accountsRead },
              { label: 'Zones (Zone Read)', ok: permissionsTarget?.detectedCapabilities.zonesRead },
              { label: 'DNS Records (DNS Read / Edit)', ok: permissionsTarget?.detectedCapabilities.dnsRead },
              { label: 'Tunnels (Cloudflare Tunnel Read / Edit)', ok: permissionsTarget?.detectedCapabilities.tunnelsRead },
              { label: 'Private Network Routes (Zero Trust)', ok: permissionsTarget?.detectedCapabilities.zeroTrustRoutesRead },
              { label: 'Cloudflare Access (Apps & Policies)', ok: permissionsTarget?.detectedCapabilities.accessRead },
            ].map((item) => (
              <div key={item.label} className="flex items-center justify-between rounded-md border border-border px-3 py-2">
                <span>{item.label}</span>
                {item.ok ? (
                  <span className="inline-flex items-center gap-1 text-emerald-500 font-medium">
                    <CheckCircle2 className="h-3.5 w-3.5" /> Granted
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-amber-500 font-medium">
                    <XCircle className="h-3.5 w-3.5" /> Missing
                  </span>
                )}
              </div>
            ))}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPermissionsTarget(null)}>Close</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Rename Connection Dialog */}
      <Dialog open={Boolean(renameTarget)} onOpenChange={(open) => !open && setRenameTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Rename Connection</DialogTitle>
            <DialogDescription>Choose a display label for this Cloudflare connection.</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="rename-cf">Connection name</Label>
            <Input
              id="rename-cf"
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRenameTarget(null)}>Cancel</Button>
            <Button
              loading={renameConn.isPending}
              loadingText="Saving…"
              disabled={renameValue.trim().length < 2}
              onClick={() => renameConn.mutate()}
            >
              Save Name
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Replace API Token Dialog */}
      <Dialog open={Boolean(replaceTarget)} onOpenChange={(open) => !open && setReplaceTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Replace API Token — {replaceTarget?.label}</DialogTitle>
            <DialogDescription>
              The new token is verified with Cloudflare before replacing your stored credential. If validation fails, your existing connection is preserved.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="replace-cf-token">New Cloudflare API token</Label>
            <div className="relative">
              <Input
                id="replace-cf-token"
                type={showReplaceToken ? 'text' : 'password'}
                autoComplete="off"
                spellCheck={false}
                value={replaceTokenValue}
                onChange={(e) => setReplaceTokenValue(e.target.value)}
                placeholder="Paste replacement API token"
                className="pr-10 font-mono text-xs"
              />
              <button
                type="button"
                onClick={() => setShowReplaceToken((v) => !v)}
                aria-label={showReplaceToken ? 'Hide token' : 'Show token'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              >
                {showReplaceToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setReplaceTarget(null)}>Cancel</Button>
            <Button
              loading={replaceToken.isPending}
              loadingText="Validating…"
              disabled={!replaceTokenValue.trim()}
              onClick={() => replaceToken.mutate()}
            >
              Validate &amp; Replace
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Disconnect Confirmation AlertDialog */}
      <AlertDialog open={Boolean(disconnectTarget)} onOpenChange={(open) => !open && setDisconnectTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Disconnect {disconnectTarget?.label}?</AlertDialogTitle>
            <AlertDialogDescription>
              This removes the encrypted API token and cached resource metadata from Connect. It does <strong>not</strong> delete your remote Cloudflare tunnels, DNS records, or domains.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button variant="outline" onClick={() => setDisconnectTarget(null)}>Cancel</Button>
            <Button
              variant="destructive"
              loading={disconnectConn.isPending}
              loadingText="Disconnecting…"
              onClick={() => disconnectConn.mutate()}
            >
              Disconnect
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
