# Quick Start

Get HostQubix Connect running in under a minute.

## 1. Verify your environment

```bash
connect doctor
```

This checks Node.js, data directories, master encryption key, native service manager, `cloudflared`, gateway listener, DNS, and TLS connectivity.

## 2. Start Connect

```bash
connect start
```

Default local endpoints:

- **Dashboard:** `http://127.0.0.1:3080`
- **Reverse Proxy Gateway:** `http://127.0.0.1:9080`

To run without opening a browser:

```bash
connect start --background --no-browser
```

## 3. Check runtime status

```bash
connect status
connect status --json
```

## 4. Enable automatic startup (optional)

```bash
connect service install --user --enable --start
connect service status
```

## 5. Stop Connect

```bash
connect stop
```

Next: [First Run](./first-run.md) · [CLI Command Reference](../cli/command-reference.md)
