'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Lock } from 'lucide-react';
import { toast } from 'sonner';
import { ApiClientError, apiFetch } from '@/lib/api-client';
import { ConnectLogo } from '@/components/shared/connect-logo';
import { useGlobalProgress } from '@/components/shared/top-progress-bar';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Label } from '@/components/ui/input';

export default function LoginPage() {
  const router = useRouter();
  const progress = useGlobalProgress();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [needsTotp, setNeedsTotp] = useState(false);
  const [rememberMe, setRememberMe] = useState(false);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      await apiFetch('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          email,
          password,
          rememberMe,
          ...(needsTotp && totpCode ? { totpCode } : {}),
        }),
      });
      progress.start();
      router.push('/');
      router.refresh();
    } catch (err) {
      if (err instanceof ApiClientError && err.code === 'TOTP_REQUIRED') {
        setNeedsTotp(true);
        toast.info('Enter your 6-digit two-factor authentication code.');
      } else {
        toast.error((err as Error).message);
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-6">
      <Card className="w-full max-w-sm">
        <CardHeader className="text-center">
          <div className="mx-auto mb-2 flex justify-center">
            <ConnectLogo size={40} />
          </div>
          <CardTitle>Connect</CardTitle>
          <CardDescription>Sign in to your local development console</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="email">Email</Label>
              <Input
                id="email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="password">Password</Label>
              <Input
                id="password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
            {needsTotp && (
              <div className="space-y-1.5">
                <Label htmlFor="totp">Two-Factor Code</Label>
                <Input
                  id="totp"
                  placeholder="123456"
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value)}
                />
              </div>
            )}
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <input
                type="checkbox"
                checked={rememberMe}
                onChange={(e) => setRememberMe(e.target.checked)}
              />
              Remember this device for 30 days
            </label>
            <Button type="submit" className="w-full" loading={loading} loadingText="Signing in…">
              <Lock className="h-3.5 w-3.5" />
              Sign In
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
