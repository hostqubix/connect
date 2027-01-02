# Complete CLI Command Reference

> Auto-generated from `src/cli/registry.ts`. Do not edit manually; run `connect docs generate --commands`.

Total registered commands: **212**

| Command | Group | Permissions | JSON | Description |
|---|---|---|---|---|
| `connect init` | lifecycle | user | Yes | Initialize Connect data directories, configuration, encryption key, and SQLite database. |
| `connect start` | lifecycle | user | Yes | Start the Connect runtime (Web dashboard, Worker, and Gateway). |
| `connect stop` | lifecycle | user | Yes | Gracefully stop the running Connect runtime supervisor and managed components. |
| `connect restart` | lifecycle | user | Yes | Restart the Connect runtime or native background service. |
| `connect status` | lifecycle | user | Yes | Display runtime, service, component, database, queue, and resource status. |
| `connect doctor` | lifecycle | user | Yes | Run environment, runtime, database, service, port, and integration health checks. |
| `connect open` | lifecycle | user | No | Open the local Connect web dashboard URL in the default browser. |
| `connect info` | lifecycle | user | Yes | Display installed version, paths, platform capabilities, and ports. |
| `connect logs` | lifecycle | user | No | Inspect structured Connect component logs. |
| `connect menu` | lifecycle | user | No | Open the interactive Connect terminal management console. |
| `connect manage` | lifecycle | user | No | Alias for `connect menu` interactive terminal management console. |
| `connect repair` | lifecycle | user | Yes | Safely repair directories, database migrations, integrity, and installed service paths. |
| `connect config` | configuration | user | Yes | Inspect, validate, or update Connect paths, ports, and update configuration. |
| `connect clear` | lifecycle | user | Yes | Interactively select and clear logs and received runtime data. Never deletes credentials, accounts, projects, or mailbox definitions. |
| `connect reset` | lifecycle | user | Yes | Reset local Connect state (requires confirmation; never deletes project source code). |
| `connect uninstall` | lifecycle | user | Yes | Stop services, remove service registration, and remove the global npm package. Preserves user data by default. |
| `connect completion` | lifecycle | user | No | Generate shell completion scripts (bash, zsh, fish, powershell). |
| `connect help` | lifecycle | user | No | Show help for Connect or a specific command. |
| `connect runtime run` | lifecycle | user | No | Internal unified process supervisor managing Web, Worker, and Gateway. |
| `connect service install` | services | optional-admin | Yes | Manage native OS background service (install). |
| `connect service uninstall` | services | optional-admin | Yes | Manage native OS background service (uninstall). |
| `connect service start` | services | optional-admin | Yes | Manage native OS background service (start). |
| `connect service stop` | services | optional-admin | Yes | Manage native OS background service (stop). |
| `connect service restart` | services | optional-admin | Yes | Manage native OS background service (restart). |
| `connect service status` | services | optional-admin | Yes | Manage native OS background service (status). |
| `connect service enable` | services | optional-admin | Yes | Manage native OS background service (enable). |
| `connect service disable` | services | optional-admin | Yes | Manage native OS background service (disable). |
| `connect service logs` | services | optional-admin | Yes | Manage native OS background service (logs). |
| `connect service doctor` | services | optional-admin | Yes | Manage native OS background service (doctor). |
| `connect service repair` | services | optional-admin | Yes | Manage native OS background service (repair). |
| `connect autostart enable` | autostart | optional-admin | Yes | Enable automatic startup via the native service manager. |
| `connect autostart disable` | autostart | optional-admin | Yes | Disable automatic startup via the native service manager. |
| `connect autostart status` | autostart | optional-admin | Yes | Inspect automatic startup via the native service manager. |
| `connect update` | updates | user | Yes | Check or install HostQubix Connect updates using Node.js. |
| `connect update settings` | updates | user | Yes | Manage Connect application update settings. |
| `connect update enable` | updates | user | Yes | Manage Connect application update enable. |
| `connect update disable` | updates | user | Yes | Manage Connect application update disable. |
| `connect update status` | updates | user | Yes | Manage Connect application update status. |
| `connect update resume` | updates | user | Yes | Manage Connect application update resume. |
| `connect update retry` | updates | user | Yes | Manage Connect application update retry. |
| `connect update cancel` | updates | user | Yes | Manage Connect application update cancel. |
| `connect update rollback` | updates | user | Yes | Manage Connect application update rollback. |
| `connect update history` | updates | user | Yes | Manage Connect application update history. |
| `connect update logs` | updates | user | Yes | Manage Connect application update logs. |
| `connect update doctor` | updates | user | Yes | Manage Connect application update doctor. |
| `connect check-update` | updates | user | Yes | Alias for `connect update --check`. |
| `connect updates` | updates | user | Yes | Display update status and available update management commands. |
| `connect queue status` | queue | user | Yes | SQLite persistent background queue: status. |
| `connect queue list` | queue | user | Yes | SQLite persistent background queue: list. |
| `connect queue failed` | queue | user | Yes | SQLite persistent background queue: failed. |
| `connect queue retry` | queue | user | Yes | SQLite persistent background queue: retry. |
| `connect queue cancel` | queue | user | Yes | SQLite persistent background queue: cancel. |
| `connect queue pause` | queue | user | Yes | SQLite persistent background queue: pause. |
| `connect queue resume` | queue | user | Yes | SQLite persistent background queue: resume. |
| `connect queue purge` | queue | user | Yes | SQLite persistent background queue: purge. |
| `connect projects list` | projects | user | Yes | Local development project management: list. |
| `connect projects add` | projects | user | Yes | Local development project management: add. |
| `connect projects import` | projects | user | Yes | Local development project management: import. |
| `connect projects info` | projects | user | Yes | Local development project management: info. |
| `connect projects start` | projects | user | Yes | Local development project management: start. |
| `connect projects stop` | projects | user | Yes | Local development project management: stop. |
| `connect projects restart` | projects | user | Yes | Local development project management: restart. |
| `connect projects logs` | projects | user | Yes | Local development project management: logs. |
| `connect projects remove` | projects | user | Yes | Local development project management: remove. |
| `connect tunnel list` | tunnels | user | Yes | Cloudflare Tunnel lifecycle: list. |
| `connect tunnel create` | tunnels | user | Yes | Cloudflare Tunnel lifecycle: create. |
| `connect tunnel quick` | tunnels | user | Yes | Cloudflare Tunnel lifecycle: quick. |
| `connect tunnel start` | tunnels | user | Yes | Cloudflare Tunnel lifecycle: start. |
| `connect tunnel stop` | tunnels | user | Yes | Cloudflare Tunnel lifecycle: stop. |
| `connect tunnel restart` | tunnels | user | Yes | Cloudflare Tunnel lifecycle: restart. |
| `connect tunnel status` | tunnels | user | Yes | Cloudflare Tunnel lifecycle: status. |
| `connect tunnel logs` | tunnels | user | Yes | Cloudflare Tunnel lifecycle: logs. |
| `connect tunnel delete` | tunnels | user | Yes | Cloudflare Tunnel lifecycle: delete. |
| `connect cloudflare accounts` | cloudflare | user | Yes | Cloudflare account and API management: accounts. |
| `connect cloudflare login` | cloudflare | user | Yes | Cloudflare account and API management: login. |
| `connect cloudflare logout` | cloudflare | user | Yes | Cloudflare account and API management: logout. |
| `connect cloudflare status` | cloudflare | user | Yes | Cloudflare account and API management: status. |
| `connect cloudflare sync` | cloudflare | user | Yes | Cloudflare account and API management: sync. |
| `connect cloudflare zones` | cloudflare | user | Yes | Cloudflare account and API management: zones. |
| `connect cloudflare doctor` | cloudflare | user | Yes | Cloudflare account and API management: doctor. |
| `connect dns list` | dns | user | Yes | DNS record management and lookup: list. |
| `connect dns add` | dns | user | Yes | DNS record management and lookup: add. |
| `connect dns update` | dns | user | Yes | DNS record management and lookup: update. |
| `connect dns delete` | dns | user | Yes | DNS record management and lookup: delete. |
| `connect dns lookup` | dns | user | Yes | DNS record management and lookup: lookup. |
| `connect ports list` | ports | user | Yes | Local listening port discovery and inspection: list. |
| `connect ports check` | ports | user | Yes | Local listening port discovery and inspection: check. |
| `connect ports find` | ports | user | Yes | Local listening port discovery and inspection: find. |
| `connect ports inspect` | ports | user | Yes | Local listening port discovery and inspection: inspect. |
| `connect domains list` | domains | optional-admin | Yes | Local domain mapping (.test): list. |
| `connect domains add` | domains | optional-admin | Yes | Local domain mapping (.test): add. |
| `connect domains remove` | domains | optional-admin | Yes | Local domain mapping (.test): remove. |
| `connect domains status` | domains | optional-admin | Yes | Local domain mapping (.test): status. |
| `connect domains doctor` | domains | optional-admin | Yes | Local domain mapping (.test): doctor. |
| `connect certificates list` | certificates | optional-admin | Yes | Local HTTPS certificate management: list. |
| `connect certificates create` | certificates | optional-admin | Yes | Local HTTPS certificate management: create. |
| `connect certificates renew` | certificates | optional-admin | Yes | Local HTTPS certificate management: renew. |
| `connect certificates trust` | certificates | optional-admin | Yes | Local HTTPS certificate management: trust. |
| `connect certificates untrust` | certificates | optional-admin | Yes | Local HTTPS certificate management: untrust. |
| `connect certificates remove` | certificates | optional-admin | Yes | Local HTTPS certificate management: remove. |
| `connect gateway status` | gateway | user | Yes | Reverse proxy gateway control: status. |
| `connect gateway routes` | gateway | user | Yes | Reverse proxy gateway control: routes. |
| `connect gateway reload` | gateway | user | Yes | Reverse proxy gateway control: reload. |
| `connect gateway logs` | gateway | user | Yes | Reverse proxy gateway control: logs. |
| `connect traffic list` | traffic | user | Yes | HTTP traffic inspection: list. |
| `connect traffic inspect` | traffic | user | Yes | HTTP traffic inspection: inspect. |
| `connect traffic replay` | traffic | user | Yes | HTTP traffic inspection: replay. |
| `connect traffic export` | traffic | user | Yes | HTTP traffic inspection: export. |
| `connect traffic clear` | traffic | user | Yes | HTTP traffic inspection: clear. |
| `connect traffic pause` | traffic | user | Yes | HTTP traffic inspection: pause. |
| `connect traffic resume` | traffic | user | Yes | HTTP traffic inspection: resume. |
| `connect api request` | api-client | user | Yes | Built-in API testing client: request. |
| `connect api collections` | api-client | user | Yes | Built-in API testing client: collections. |
| `connect api import` | api-client | user | Yes | Built-in API testing client: import. |
| `connect api export` | api-client | user | Yes | Built-in API testing client: export. |
| `connect api history` | api-client | user | Yes | Built-in API testing client: history. |
| `connect webhooks list` | webhooks | user | Yes | Local webhook endpoints and replay: list. |
| `connect webhooks create` | webhooks | user | Yes | Local webhook endpoints and replay: create. |
| `connect webhooks inspect` | webhooks | user | Yes | Local webhook endpoints and replay: inspect. |
| `connect webhooks replay` | webhooks | user | Yes | Local webhook endpoints and replay: replay. |
| `connect webhooks delete` | webhooks | user | Yes | Local webhook endpoints and replay: delete. |
| `connect mail status` | mail | user | Yes | Native local multi-mailbox SMTP testing: status. |
| `connect mail start` | mail | user | Yes | Native local multi-mailbox SMTP testing: start. |
| `connect mail stop` | mail | user | Yes | Native local multi-mailbox SMTP testing: stop. |
| `connect mail restart` | mail | user | Yes | Native local multi-mailbox SMTP testing: restart. |
| `connect mail inbox` | mail | user | Yes | Native local multi-mailbox SMTP testing: inbox. |
| `connect mail list` | mail | user | Yes | Native local multi-mailbox SMTP testing: list. |
| `connect mail show` | mail | user | Yes | Native local multi-mailbox SMTP testing: show. |
| `connect mail delete` | mail | user | Yes | Native local multi-mailbox SMTP testing: delete. |
| `connect mail clear` | mail | user | Yes | Native local multi-mailbox SMTP testing: clear. |
| `connect mail stats` | mail | user | Yes | Native local multi-mailbox SMTP testing: stats. |
| `connect mail test` | mail | user | Yes | Native local multi-mailbox SMTP testing: test. |
| `connect mail config` | mail | user | Yes | Native local multi-mailbox SMTP testing: config. |
| `connect mail logs` | mail | user | Yes | Native local multi-mailbox SMTP testing: logs. |
| `connect mail doctor` | mail | user | Yes | Native local multi-mailbox SMTP testing: doctor. |
| `connect mail domain` | mail | user | Yes | Native local multi-mailbox SMTP testing: domain. |
| `connect mail mailbox` | mail | user | Yes | Native local multi-mailbox SMTP testing: mailbox. |
| `connect mail alias` | mail | user | Yes | Native local multi-mailbox SMTP testing: alias. |
| `connect mail messages` | mail | user | Yes | Native local multi-mailbox SMTP testing: messages. |
| `connect monitor list` | monitoring | user | Yes | Health check monitoring: list. |
| `connect monitor add` | monitoring | user | Yes | Health check monitoring: add. |
| `connect monitor remove` | monitoring | user | Yes | Health check monitoring: remove. |
| `connect monitor status` | monitoring | user | Yes | Health check monitoring: status. |
| `connect monitor check` | monitoring | user | Yes | Health check monitoring: check. |
| `connect monitor pause` | monitoring | user | Yes | Health check monitoring: pause. |
| `connect monitor resume` | monitoring | user | Yes | Health check monitoring: resume. |
| `connect docker status` | docker | user | Yes | Optional Docker management: status. |
| `connect docker containers` | docker | user | Yes | Optional Docker management: containers. |
| `connect docker images` | docker | user | Yes | Optional Docker management: images. |
| `connect docker volumes` | docker | user | Yes | Optional Docker management: volumes. |
| `connect docker networks` | docker | user | Yes | Optional Docker management: networks. |
| `connect docker start` | docker | user | Yes | Optional Docker management: start. |
| `connect docker stop` | docker | user | Yes | Optional Docker management: stop. |
| `connect docker restart` | docker | user | Yes | Optional Docker management: restart. |
| `connect docker logs` | docker | user | Yes | Optional Docker management: logs. |
| `connect docker compose` | docker | user | Yes | Optional Docker management: compose. |
| `connect database status` | database | user | Yes | SQLite database maintenance: status. |
| `connect database check` | database | user | Yes | SQLite database maintenance: check. |
| `connect database migrate` | database | user | Yes | SQLite database maintenance: migrate. |
| `connect database optimize` | database | user | Yes | SQLite database maintenance: optimize. |
| `connect backup create` | backup | user | Yes | Consistent SQLite backup management: create. |
| `connect backup list` | backup | user | Yes | Consistent SQLite backup management: list. |
| `connect backup verify` | backup | user | Yes | Consistent SQLite backup management: verify. |
| `connect backup restore` | backup | user | Yes | Consistent SQLite backup management: restore. |
| `connect backup export` | backup | user | Yes | Consistent SQLite backup management: export. |
| `connect backup delete` | backup | user | Yes | Consistent SQLite backup management: delete. |
| `connect diagnostics network` | diagnostics | user | Yes | Network and system diagnostics: network. |
| `connect diagnostics dns` | diagnostics | user | Yes | Network and system diagnostics: dns. |
| `connect diagnostics http` | diagnostics | user | Yes | Network and system diagnostics: http. |
| `connect diagnostics tcp` | diagnostics | user | Yes | Network and system diagnostics: tcp. |
| `connect diagnostics tls` | diagnostics | user | Yes | Network and system diagnostics: tls. |
| `connect diagnostics export` | diagnostics | user | Yes | Network and system diagnostics: export. |
| `connect github status` | github | maintainer | Yes | GitHub repository management: status. |
| `connect github auth` | github | maintainer | Yes | GitHub repository management: auth. |
| `connect github info` | github | maintainer | Yes | GitHub repository management: info. |
| `connect github sync` | github | maintainer | Yes | GitHub repository management: sync. |
| `connect github pull` | github | maintainer | Yes | GitHub repository management: pull. |
| `connect github push` | github | maintainer | Yes | GitHub repository management: push. |
| `connect github branches` | github | maintainer | Yes | GitHub repository management: branches. |
| `connect github tags` | github | maintainer | Yes | GitHub repository management: tags. |
| `connect github releases` | github | maintainer | Yes | GitHub repository management: releases. |
| `connect github workflows` | github | maintainer | Yes | GitHub repository management: workflows. |
| `connect github doctor` | github | maintainer | Yes | GitHub repository management: doctor. |
| `connect release` | release | maintainer | Yes | Run automated decimal-rollover release workflow (use --dry-run to preview). |
| `connect release check` | release | maintainer | Yes | Release management: check. |
| `connect release current` | release | maintainer | Yes | Release management: current. |
| `connect release next` | release | maintainer | Yes | Release management: next. |
| `connect release status` | release | maintainer | Yes | Release management: status. |
| `connect release history` | release | maintainer | Yes | Release management: history. |
| `connect release notes` | release | maintainer | Yes | Release management: notes. |
| `connect release resume` | release | maintainer | Yes | Release management: resume. |
| `connect release doctor` | release | maintainer | Yes | Release management: doctor. |
| `connect docs` | documentation | user | Yes | Open or display the HostQubix Connect documentation website URL. |
| `connect docs open` | documentation | user | Yes | End-user documentation helper: open. |
| `connect docs search` | documentation | user | Yes | End-user documentation helper: search. |
| `connect docs command` | documentation | user | Yes | End-user documentation helper: command. |
| `connect docs version` | documentation | user | Yes | End-user documentation helper: version. |
| `connect docs offline` | documentation | user | Yes | End-user documentation helper: offline. |
| `connect docs status` | documentation | maintainer | Yes | Maintainer documentation pipeline: status. |
| `connect docs init` | documentation | maintainer | Yes | Maintainer documentation pipeline: init. |
| `connect docs generate` | documentation | maintainer | Yes | Maintainer documentation pipeline: generate. |
| `connect docs screenshots` | documentation | maintainer | Yes | Maintainer documentation pipeline: screenshots. |
| `connect docs validate` | documentation | maintainer | Yes | Maintainer documentation pipeline: validate. |
| `connect docs build` | documentation | maintainer | Yes | Maintainer documentation pipeline: build. |
| `connect docs serve` | documentation | maintainer | Yes | Maintainer documentation pipeline: serve. |
| `connect docs preview` | documentation | maintainer | Yes | Maintainer documentation pipeline: preview. |
| `connect docs clean` | documentation | maintainer | Yes | Maintainer documentation pipeline: clean. |
| `connect docs sync` | documentation | maintainer | Yes | Maintainer documentation pipeline: sync. |
| `connect docs deploy` | documentation | maintainer | Yes | Maintainer documentation pipeline: deploy. |
| `connect docs deployment` | documentation | maintainer | Yes | Maintainer documentation pipeline: deployment. |
| `connect docs doctor` | documentation | maintainer | Yes | Maintainer documentation pipeline: doctor. |
| `connect docs export` | documentation | maintainer | Yes | Maintainer documentation pipeline: export. |

## Global Options

| Option | Default | Description |
|---|---|---|
| `--help, -h` | — | Display help for command |
| `--version, -v` | — | Display installed version |
| `--json` | — | Output machine-readable JSON |
| `--verbose` | — | Enable verbose diagnostic output |
| `--quiet, -q` | — | Suppress non-essential output |
| `--no-color` | — | Disable ANSI color formatting |
| `--yes, -y` | — | Skip interactive confirmation prompts |
| `--timeout <ms>` | 15000 | Operation timeout in milliseconds |
| `--config <path>` | — | Override data/config directory path |
| `--dry-run` | — | Preview changes without mutating state |

## Exit Codes

| Code | Meaning |
|---|---|
| `0` | Success |
| `1` | General runtime or command error |
| `2` | Invalid arguments or usage error |
| `3` | Validation or doctor check failure |
| `4` | Permission or authentication required |
| `5` | External dependency unavailable (e.g., gh, docker, cloudflared) |
| `130` | Interrupted by signal (SIGINT) |
