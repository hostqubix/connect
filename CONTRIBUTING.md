# Contributing to HostQubix Connect

Thank you for contributing to HostQubix Connect!

## Local Setup

```bash
git clone https://github.com/hostqubix/connect.git
cd connect
npm install
npm run typecheck
npm run lint
npm test
npm run build
```

## Development Scripts

- `npm run dev` — Launch Web, Worker, and Gateway in development mode.
- `npm run build` — Build Next.js production app, worker, gateway, scripts, and CLI (`dist/cli/index.js`).
- `npm run docs:dev` — Start local VitePress documentation server (`http://127.0.0.1:4173`).
- `npm run docs:generate` — Regenerate CLI, configuration, API, and changelog documentation.
- `npm run docs:validate` — Validate internal links, images, and secret scans.
- `npm run docs:build` — Build static HTML documentation into `docs/.vitepress/dist/`.
- `npm run release:dry-run` — Preview the next decimal rollover release plan.

## Pull Request Checklist

1. Keep TypeScript strict with zero `tsc --noEmit` errors.
2. Zero ESLint errors or warnings.
3. Add or update unit/integration/security tests for behavior changes.
4. Update `docs/` and regenerate references when adding CLI commands or configuration.
5. Never commit credentials, local SQLite databases, `.env` files, or build artifacts.
