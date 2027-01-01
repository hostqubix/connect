# Updating Connect

All update orchestration is implemented in Node.js — you never need to manually stop services, run migrations, or restart processes.

```bash
connect update --check
connect update --dry-run
connect update
```

## Channels

- `stable` (npm dist-tag `latest`)
- `alpha`, `beta`, `rc`

## Default Policy

Automatic updates default to **notify** (never silently install packages). Check `connect update doctor` if an update lock or previous state needs inspection.
