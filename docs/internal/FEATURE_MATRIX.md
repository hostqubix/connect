# HostQubix Connect — Feature Matrix

| Capability | Existing Status | Target Status | Notes |
|---|---|---|---|
| Web Dashboard (Next.js 16) | Implemented | Enhanced | Add `/help`, contextual docs links, queue/service/update panels |
| Worker Process (`processes/worker.ts`) | Implemented | Enhanced | Retain; add heartbeat & queue pause/resume/dead-letter awareness |
| Gateway Process (`processes/gateway.ts`) | Implemented | Retained | Hardened reverse proxy + WebSockets + webhooks + traffic capture |
| SQLite + Drizzle Migrations | Implemented | Enhanced | Add WAL/integrity/optimize CLI helpers |
| Global npm Package (`@hostqubix/connect`) | Missing | Implement | Add `bin.connect`, `files`, `publishConfig`, `connect.release.json` |
| Centralized Typed CLI Registry | Missing | Implement | Single source of truth for help & VitePress docs |
| Unified `connect` CLI | Missing | Implement | Full command groups with `--json`, `--yes`, `--dry-run`, completions |
| Runtime Supervisor (`connect runtime run`) | Partial (PM2/launcher) | Implement | Single-instance lock, PID identity check, backoff, crash-loop detection |
| Native Services (macOS launchd) | Detection only | Implement | LaunchAgent + LaunchDaemon plist generation, install/start/stop/repair |
| Native Services (Linux systemd) | Detection only | Implement | User + system unit generation, lingering & WSL detection |
| Native Services (Windows) | Detection only | Implement | Task Scheduler XML + Windows Service wrapper spec/adapter |
| Automatic Startup (`connect autostart`) | Missing | Implement | Delegates to native service manager |
| Persistent SQLite Job Queue | Implemented (basic) | Enhanced | Add pause/resume, dead-letter, retry/purge CLI & stats |
| Node.js Application Updater | Missing | Implement | Channels, policy, backup, detached updater, lock, resume, doctor |
| Project Manager & Detector | Implemented | Enhanced | Add CLI commands for list/add/import/info/start/stop/restart/logs/remove |
| Cloudflare Manager & Tunnels | Implemented | Enhanced | Add CLI commands for accounts/login/logout/status/sync/zones/tunnels |
| Port Discovery & Diagnostics | Implemented | Enhanced | Add CLI commands for ports/dns/http/tcp/tls/export |
| Local Domains & HTTPS Certificates | Missing | Implement | Local domain mapping, hosts/CA safety guards, CLI & inspection |
| API Client & Webhooks | Implemented | Enhanced | Add CLI commands for request/collections/import/export/history/webhooks |
| Health Monitoring | Implemented | Enhanced | Add CLI commands for list/add/remove/status/check/pause/resume |
| Docker Integration (Optional) | Detection only | Implement | Safe CLI adapter with confirmation on destructive ops |
| Backup & Restore | Implemented (no restore) | Enhanced | Add verified restore with pre-restore recovery backup & CLI |
| GitHub Manager | Missing | Implement | Discovery, auth check, fast-forward sync, branches/tags/releases/doctor |
| Decimal Rollover Versioning | Missing | Implement | `0..9` minor/patch rollover, prerelease counters, reconciliation |
| Automated Release Manager | Missing | Implement | State machine, dry-run, changelog, resume, CI orchestration |
| Root `README.md` | Partial | Rebuild | Professional GitHub README with verified status & links |
| Markdown Documentation (`docs/`) | Missing | Implement | Full hierarchy + auto-generated CLI/config/API/release refs |
| VitePress Static HTML Website | Missing | Implement | Custom theme, search, platform tabs, gallery, version selector, `/connect/` base |
| Screenshot Automation | Missing | Implement | Playwright real app capture pipeline with isolated temp DB |
| GitHub Pages Deployment | Missing | Implement | `.github/workflows/docs.yml`, `connect docs deploy/deployment/doctor` |
| CI/CD Workflows | Partial (`ci.yml`) | Complete | Add `security.yml`, `release.yml`, `publish-npm.yml`, `docs.yml` |
