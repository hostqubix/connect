---
layout: home

hero:
  name: HostQubix Connect
  text: The all-in-one local development control center.
  tagline: Projects, Cloudflare Tunnels, DNS, ports, local domains, HTTPS, reverse proxy traffic inspection, API client, webhooks, monitoring, queue, native services, and automated releases — in one CLI and dashboard.
  image:
    src: /connect-logo.png
    alt: HostQubix Connect
  actions:
    - theme: brand
      text: Quick Start
      link: /getting-started/quick-start
    - theme: alt
      text: CLI Reference
      link: /cli/command-reference
    - theme: alt
      text: GitHub
      link: https://github.com/hostqubix/connect

features:
  - title: Unified Node.js CLI
    details: One global executable (`connect`) covering runtime lifecycle, services, autostart, updates, queue, toolkit, GitHub, releases, and documentation.
  - title: Cross-Platform Native Services
    details: Manage macOS LaunchAgents/LaunchDaemons, Linux systemd units, and Windows Task Scheduler / WinSW without manual OS service commands.
  - title: Cloudflare Tunnels & DNS
    details: Scoped API token auth, zone discovery, named and Quick Tunnels, protected 0600 connector token files, and one-click traffic inspection routing.
  - title: Traffic Inspector & API Client
    details: Streaming reverse proxy gateway on 127.0.0.1:9080 with WebSockets, redacted encrypted payloads, live SSE, replay, cURL export, and webhook testing.
  - title: SQLite Persistent Queue
    details: No Redis required. Atomic job leasing, retries with exponential backoff, pause/resume, health monitoring, and WAL-consistent backups.
  - title: Decimal Rollover Releases
    details: Automated versioning (1.0.9 → 1.1.0, 1.9.9 → 2.0.0), dry-run planning, CI npm trusted publishing, and static GitHub Pages docs deployment.
---

## Install & Launch

<VersionSelector />

<InstallCommand command="npm install -g @hostqubix/connect" label="Global npm install" />

```bash
connect doctor
connect start
```

> **Publication note:** `@hostqubix/connect` and `https://hostqubix.github.io/connect/` reflect the configured release and GitHub Pages targets. Until the repository owner authorizes the first npm release and Pages deployment, build and run from the source checkout.

## Supported Platforms

<CompatibilityTable />
