# Frequently Asked Questions

## Does Connect require a cloud account or subscription?
No. Connect is local-first and single-user by default. Optional integrations such as Cloudflare Tunnels require your own Cloudflare API token.

## Do I need Redis or Docker?
No. Connect uses SQLite in WAL mode for both application data and the persistent background job queue. Docker is strictly optional.

## Do I need to run PM2 manually?
No. The unified `connect runtime run` supervisor manages Web, Worker, and Gateway processes and integrates with your native OS service manager.

## Where is my data stored?
Outside the npm package directory, in your OS application data directory (overridable via `CONNECT_HOME` or `CONNECT_DATA_DIR`).

## Does `npm install -g @hostqubix/connect` modify system services?
No. Service installation is always opt-in via `connect service install --user` or `--system`.

## Does decimal rollover `1.9.9 → 2.0.0` always mean breaking changes?
No. See [Decimal Rollover Versioning](./releases/versioning.md).
