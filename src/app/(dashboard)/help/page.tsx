import Link from 'next/link';
import { BookOpen, ExternalLink, LifeBuoy, Terminal, Shield, RefreshCw, AlertCircle, Rocket } from 'lucide-react';
import { APP_VERSION } from '@/config/constants';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/shared/page-header';
import { Badge } from '@/components/ui/badge';

const DOCS_BASE = 'https://hostqubix.github.io/connect/';

const DOC_SECTIONS = [
  {
    title: 'Getting Started',
    description: 'Install globally via npm, run your first diagnostics, and launch Connect.',
    href: `${DOCS_BASE}getting-started/installation.html`,
    icon: Rocket,
  },
  {
    title: 'CLI Reference',
    description: 'Explore every connect command, option, JSON flag, and exit code.',
    href: `${DOCS_BASE}cli/command-reference.html`,
    icon: Terminal,
  },
  {
    title: 'Native Services & Autostart',
    description: 'Configure LaunchAgent, systemd, or Windows Task Scheduler background services.',
    href: `${DOCS_BASE}services/`,
    icon: RefreshCw,
  },
  {
    title: 'Security Model',
    description: 'Learn about encryption, credential storage, SSRF protection, and exposure consent.',
    href: `${DOCS_BASE}security/security-model.html`,
    icon: Shield,
  },
  {
    title: 'Troubleshooting',
    description: 'Diagnose port conflicts, tunnel errors, service issues, and update recovery.',
    href: `${DOCS_BASE}troubleshooting/`,
    icon: AlertCircle,
  },
  {
    title: 'Release Notes',
    description: 'Review version history and custom decimal rollover release rules.',
    href: `${DOCS_BASE}releases/changelog/`,
    icon: BookOpen,
  },
];

export default function HelpDocumentationPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Help & Documentation"
        description="Version-aware guides, CLI reference, troubleshooting, and diagnostics for HostQubix Connect."
        actions={
          <Button asChild variant="outline" size="sm">
            <a href={DOCS_BASE} target="_blank" rel="noopener noreferrer">
              Open Docs Website
              <ExternalLink className="ml-2 h-3.5 w-3.5" />
            </a>
          </Button>
        }
      />

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <LifeBuoy className="h-5 w-5 text-primary" />
              <CardTitle className="text-base">Installed Runtime Information</CardTitle>
            </div>
            <Badge variant="secondary">v{APP_VERSION}</Badge>
          </div>
          <CardDescription>
            Documentation URL target: <code className="font-mono text-xs">{DOCS_BASE}</code> (public static GitHub Pages website).
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 text-sm sm:grid-cols-3">
          <div className="rounded-md border border-border p-3">
            <p className="text-xs text-muted-foreground">Package</p>
            <p className="mt-1 font-mono text-xs font-medium">@hostqubix/connect</p>
          </div>
          <div className="rounded-md border border-border p-3">
            <p className="text-xs text-muted-foreground">CLI Executable</p>
            <p className="mt-1 font-mono text-xs font-medium">connect --help</p>
          </div>
          <div className="rounded-md border border-border p-3">
            <p className="text-xs text-muted-foreground">Supported Platforms</p>
            <p className="mt-1 text-xs font-medium">Windows · macOS · Linux</p>
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {DOC_SECTIONS.map((section) => {
          const Icon = section.icon;
          return (
            <Card key={section.title} className="flex flex-col justify-between">
              <CardHeader>
                <div className="flex items-center gap-2">
                  <Icon className="h-4 w-4 text-primary" />
                  <CardTitle className="text-sm">{section.title}</CardTitle>
                </div>
                <CardDescription className="text-xs">{section.description}</CardDescription>
              </CardHeader>
              <CardContent>
                <Button asChild variant="ghost" size="sm" className="px-0 text-xs">
                  <a href={section.href} target="_blank" rel="noopener noreferrer">
                    Read guide <ExternalLink className="ml-1.5 h-3 w-3" />
                  </a>
                </Button>
              </CardContent>
            </Card>
          );
        })}
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Quick CLI & Local Links</CardTitle>
          <CardDescription>Useful commands and built-in diagnostic screens.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <pre className="overflow-x-auto rounded-md border border-border bg-muted/40 p-3 font-mono text-xs">
{`connect doctor                  # Run environment & runtime checks
connect status                  # Show runtime, service, DB, and queue status
connect service status          # Inspect native OS background service
connect update --check          # Check for newer releases
connect docs search "tunnel"    # Search local command index
connect diagnostics export      # Export diagnostic report JSON`}
          </pre>
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline" size="sm">
              <Link href="/devtools/diagnostics">Open Network Diagnostics</Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link href="/infrastructure/processes">Processes & Queue</Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <a href="https://github.com/hostqubix/connect/issues" target="_blank" rel="noopener noreferrer">
                GitHub Issues <ExternalLink className="ml-1.5 h-3 w-3" />
              </a>
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
