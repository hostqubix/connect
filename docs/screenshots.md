# Screenshot Gallery

Real application screenshots captured automatically via Playwright against an isolated temporary database and seeded demo data.

Run the capture pipeline locally:

```bash
connect docs screenshots
connect docs screenshots --theme dark
connect docs screenshots --theme light
connect docs screenshots --check
```

> Screenshot files are saved under `docs/public/screenshots/` and validated during `connect docs validate`.
