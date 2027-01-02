# Interactive Terminal UI & Logs (`connect logs` / `npm run dev`)

HostQubix Connect includes a full interactive Ink 7 (React) Terminal UI inspired by Laravel's interactive development terminal — zero `tmux`, `screen`, Go, Python, or Rust required.

## Usage

```bash
# Development mode (auto-launches interactive TUI on supported TTYs)
npm run dev
npm run dev:plain    # Classic plain stdout output
npm run dev:tui      # Force TUI mode

# Runtime log viewer (attach mode — quitting leaves Connect running)
connect logs
connect logs web
connect logs worker
connect logs gateway
connect logs mail
connect logs cloudflare
connect logs system
connect logs --errors

# Non-interactive / CI / piped output (no ANSI cursor codes)
connect logs mail --plain --no-follow --tail 100
connect logs --json --no-follow
connect logs --errors --level error --search "timeout"
```

## Screens

| Key | Screen | Contents |
|---|---|---|
| `1` | Overview | Version, Node.js, supervisor PID/uptime, endpoints, process CPU/memory table |
| `2` | Web | Next.js dashboard logs & compilation output |
| `3` | Worker | Background queue & job execution logs |
| `4` | Gateway | Reverse proxy logs |
| `5` | Mail / SMTP | SMTP status, mailbox stats table, and live SMTP capture logs |
| `6` | Cloudflare | Tunnel & connector logs |
| `7` | Database | SQLite integrity, DB/WAL/email/log storage, queue counts |
| `8` | System | Memory bar, uptime, storage metrics, supervisor logs |
| `9` | Errors | Aggregated warnings & errors from all services |
| `0` | Diagnostics | Live `connect doctor` checks |

## Keyboard Shortcuts

- `Tab` / `Shift+Tab` — Next / previous screen
- `0–9` — Jump directly to screen
- `↑` / `↓` / `PgUp` / `PgDn` — Scroll logs
- `/` — Search current logs (`Esc` or `Enter` to finish)
- `f` — Cycle severity filter (`all` → `warn+err` → `errors`)
- `p` — Pause / resume live streaming
- `s` — Toggle auto-follow
- `c` — Clear visible log buffer (never deletes persistent log files)
- `w` / `t` — Toggle line wrapping / timestamps
- `r` — Refresh runtime snapshot & diagnostics
- `e` — Jump to Errors screen
- `?` — Toggle keyboard help
- `q` / `Ctrl+C` — Quit (`dev` stops owned dev processes; `attach` leaves Connect running)

## Development Session Tracking

When started via `npm run dev`, Connect writes live process metadata to `runtime/dev-session.json` so the `Overview` screen displays accurate running status, real PIDs, CPU, memory, and uptime (never showing stale uptime for stopped processes). On exit, `dev-session.json` is removed cleanly.

To clear log files and received data interactively without deleting credentials, use [`connect clear` / `npm run clear`](/cli/clear).

## Security

- Untrusted log lines strip dangerous OSC/terminal escape sequences to prevent clipboard or title injection.
- API tokens, passwords, cookies, OTP codes, and password-reset URLs are automatically redacted before display.
- Log readers stay strictly inside Connect's configured `logsDir` via `resolveSafeChildPath`.
