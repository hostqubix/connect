'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FolderGit2, Play, Plus, Search, Square, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { apiFetch } from '@/lib/api-client';
import { EmptyState, PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input, Label } from '@/components/ui/input';
import { StatusBadge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';

interface DetectedProject {
  directoryPath: string;
  suggestedName: string;
  framework: string;
  packageManager: string | null;
  defaultPort: number | null;
  detectedFiles: string[];
  suggestedServices: Array<{
    name: string;
    serviceType: string;
    command: string;
    args: string[];
    port: number | null;
    protocol: 'http' | 'https';
  }>;
}

interface ProjectListItem {
  id: string;
  name: string;
  directoryPath: string;
  framework: string;
  packageManager: string | null;
  defaultPort: number | null;
  serviceCount: number;
  runningServiceCount: number;
  services: Array<{
    id: string;
    name: string;
    command: string;
    args: string[];
    port: number | null;
    protocol: string;
    process: { status: string; pid: number | null; lastError: string | null } | null;
  }>;
}

export default function ProjectsPage() {
  const qc = useQueryClient();
  const [dirInput, setDirInput] = useState('');
  const [detected, setDetected] = useState<DetectedProject | null>(null);
  const [projectName, setProjectName] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['projects'],
    queryFn: () => apiFetch<{ projects: ProjectListItem[] }>('/api/projects'),
    refetchInterval: 5000,
  });

  const detectMutation = useMutation({
    mutationFn: (directoryPath: string) =>
      apiFetch<DetectedProject>('/api/projects', {
        method: 'POST',
        body: JSON.stringify({ action: 'detect', directoryPath }),
      }),
    onSuccess: (res) => {
      setDetected(res);
      setProjectName(res.suggestedName);
      toast.success(`Detected ${res.framework} project (${res.suggestedServices.length} suggested services).`);
    },
    onError: (err) => toast.error((err as Error).message),
  });

  const createMutation = useMutation({
    mutationFn: () =>
      apiFetch('/api/projects', {
        method: 'POST',
        body: JSON.stringify({
          action: 'create',
          name: projectName || detected?.suggestedName,
          directoryPath: detected?.directoryPath,
          framework: detected?.framework,
          packageManager: detected?.packageManager,
          defaultPort: detected?.defaultPort,
          services: detected?.suggestedServices || [],
        }),
      }),
    onSuccess: () => {
      toast.success('Project registered.');
      setDetected(null);
      setDirInput('');
      setProjectName('');
      void qc.invalidateQueries({ queryKey: ['projects'] });
    },
    onError: (err) => toast.error((err as Error).message),
  });

  const controlMutation = useMutation({
    mutationFn: (payload: { action: 'start_service' | 'stop_service'; serviceId: string }) =>
      apiFetch('/api/projects', { method: 'POST', body: JSON.stringify(payload) }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['projects'] });
    },
    onError: (err) => toast.error((err as Error).message),
  });

  const deleteMutation = useMutation({
    mutationFn: (projectId: string) =>
      apiFetch('/api/projects', { method: 'DELETE', body: JSON.stringify({ projectId }) }),
    onSuccess: () => {
      toast.success('Project removed.');
      void qc.invalidateQueries({ queryKey: ['projects'] });
    },
    onError: (err) => toast.error((err as Error).message),
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="My Projects"
        description="Register local directories to automatically detect frameworks, scripts, and manage development services."
      />

      <Card>
        <CardHeader>
          <CardTitle>Register Local Project</CardTitle>
          <CardDescription>
            Inspect a project folder without executing any scripts until you explicitly start a service.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex gap-2">
            <Input
              placeholder="/path/to/your/project"
              value={dirInput}
              onChange={(e) => setDirInput(e.target.value)}
            />
            <Button
              variant="outline"
              loading={detectMutation.isPending}
              loadingText="Inspecting…"
              onClick={() => detectMutation.mutate(dirInput)}
              disabled={!dirInput.trim()}
            >
              <Search className="h-4 w-4" /> Inspect
            </Button>
          </div>

          {detected && (
            <div className="rounded-md border border-border p-4 space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1">
                  <Label>Project Name</Label>
                  <Input value={projectName} onChange={(e) => setProjectName(e.target.value)} />
                </div>
                <div>
                  <p className="text-muted-foreground">Framework</p>
                  <p className="font-medium mt-1.5 uppercase">{detected.framework}</p>
                </div>
                <div>
                  <p className="text-muted-foreground">Package Manager / Port</p>
                  <p className="font-mono mt-1.5">
                    {detected.packageManager || '—'} · {detected.defaultPort || '—'}
                  </p>
                </div>
              </div>
              {detected.suggestedServices.length > 0 && (
                <div>
                  <p className="text-muted-foreground mb-1.5">Suggested Services</p>
                  <div className="space-y-1">
                    {detected.suggestedServices.map((s) => (
                      <div key={s.name} className="flex items-center justify-between rounded border border-border px-2.5 py-1.5 font-mono">
                        <span>{s.name}: {s.command} {s.args.join(' ')}</span>
                        <span className="text-muted-foreground">{s.port ? `:${s.port}` : 'worker'}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              <Button loading={createMutation.isPending} loadingText="Saving project…" onClick={() => createMutation.mutate()}>
                <Plus className="h-4 w-4" /> Save Project
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      {isLoading ? (
        <div className="grid grid-cols-1 gap-4">
          {[0, 1].map((i) => (
            <Card key={i}>
              <CardHeader className="space-y-2 pb-3">
                <Skeleton className="h-5 w-44" />
                <Skeleton className="h-3.5 w-72" />
              </CardHeader>
              <CardContent className="space-y-2">
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
              </CardContent>
            </Card>
          ))}
        </div>
      ) : data?.projects && data.projects.length > 0 ? (
        <div className="grid grid-cols-1 gap-4">
          {data.projects.map((p) => (
            <Card key={p.id}>
              <CardHeader className="flex flex-row items-start justify-between pb-3">
                <div>
                  <CardTitle className="flex items-center gap-2">
                    {p.name}
                    <StatusBadge status={p.runningServiceCount > 0 ? 'running' : 'stopped'} />
                  </CardTitle>
                  <CardDescription className="font-mono mt-1">
                    {p.framework} · {p.directoryPath}
                  </CardDescription>
                </div>
                <Button variant="ghost" size="icon" onClick={() => deleteMutation.mutate(p.id)}>
                  <Trash2 className="h-4 w-4 text-muted-foreground hover:text-destructive" />
                </Button>
              </CardHeader>
              <CardContent>
                {p.services.length > 0 ? (
                  <div className="divide-y divide-border text-xs">
                    {p.services.map((svc) => {
                      const isRunning = svc.process?.status === 'running';
                      return (
                        <div key={svc.id} className="flex items-center justify-between py-2.5 gap-3">
                          <div className="min-w-0">
                            <p className="font-medium flex items-center gap-2">
                              {svc.name}
                              <StatusBadge status={svc.process?.status || 'stopped'} />
                              {svc.process?.pid && (
                                <span className="text-[10px] font-mono text-muted-foreground">PID {svc.process.pid}</span>
                              )}
                            </p>
                            <p className="font-mono text-[11px] text-muted-foreground truncate">
                              {svc.command} {svc.args.join(' ')} {svc.port ? `(${svc.protocol}://127.0.0.1:${svc.port})` : ''}
                            </p>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            {isRunning ? (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => controlMutation.mutate({ action: 'stop_service', serviceId: svc.id })}
                              >
                                <Square className="h-3 w-3" /> Stop
                              </Button>
                            ) : (
                              <Button
                                size="sm"
                                onClick={() => controlMutation.mutate({ action: 'start_service', serviceId: svc.id })}
                              >
                                <Play className="h-3 w-3" /> Start
                              </Button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground">No services configured for this project.</p>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      ) : (
        <EmptyState
          icon={<FolderGit2 className="h-5 w-5" />}
          title="No projects registered"
          description="Enter a local project directory above to auto-detect its framework and development services."
        />
      )}
    </div>
  );
}
