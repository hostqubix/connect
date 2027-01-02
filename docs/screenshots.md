# Screenshot Gallery

Real application screenshots captured automatically via Playwright against an isolated temporary database.

## Overview Dashboard

### Dark Theme

![Control center overview dashboard (dark theme)](/screenshots/overview/dashboard-dark.png)

### Light Theme

![Control center overview dashboard (light theme)](/screenshots/overview/dashboard-light.png)

## Connect Mail V2

### Email Overview (Dark Theme)

![Connect Mail V2 overview (dark theme)](/screenshots/email/overview-dark.png)

### Email Overview (Light Theme)

![Connect Mail V2 overview (light theme)](/screenshots/email/overview-light.png)

### Multi-Mailbox Management (Dark Theme)

![Multi-mailbox management table (dark theme)](/screenshots/email/mailboxes-dark.png)

### Captured Messages (Dark Theme)

![All captured messages view (dark theme)](/screenshots/email/messages-dark.png)

### SMTP Settings (Dark Theme)

![SMTP capture settings (dark theme)](/screenshots/email/settings-dark.png)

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
