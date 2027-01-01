# Screenshot Gallery

Real application screenshots captured automatically via Playwright against an isolated temporary database.

## Onboarding — First-Time Setup Wizard

### Dark Theme

![First-time setup wizard (dark theme)](/screenshots/onboarding/first-launch-dark.png)

### Light Theme

![First-time setup wizard (light theme)](/screenshots/onboarding/first-launch-light.png)

## Regenerate Screenshots

Run the capture pipeline locally (requires Playwright browsers: `npx playwright install`):

```bash
connect docs screenshots
connect docs screenshots --theme dark
connect docs screenshots --theme light
connect docs screenshots --check
```

> Screenshot files are saved under `docs/public/screenshots/` and validated during `connect docs validate`.
