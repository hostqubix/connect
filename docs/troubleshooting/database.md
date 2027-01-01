# Database Issues

Inspect database health, size, and integrity:

```bash
connect database status
connect database check
connect database migrate
connect database optimize
```

List and restore consistent SQLite backups:

```bash
connect backup list
connect backup verify <id>
connect backup restore <id>
```

## `Could not locate drizzle/ migrations folder`

Connect resolves `drizzle/` relative to the installed `@hostqubix/connect` package root (`getInstalledPackageRoot()`), never `process.cwd()`. If an older installation shows this error, upgrade to the latest release or run `connect doctor` to confirm the package layout.

## Why Connect Uses `better-sqlite3` Instead of `node:sqlite`

We evaluated Node.js 24/26's built-in `node:sqlite` module to eliminate native install-script friction. However, `drizzle-orm@0.45.4` does **not** ship an official `node-sqlite` driver export (only `better-sqlite3`, `bun-sqlite`, `durable-sqlite`, `expo-sqlite`, `op-sqlite`, `sqlite-proxy`, `libsql`, and `prisma/sqlite`). To preserve full compatibility with Drizzle migrations, synchronous transactions, WAL mode, `backup()`, and existing user databases without introducing an unsupported adapter, Connect retains `better-sqlite3` and approves only `better-sqlite3` and `esbuild` in `package.json` `allowScripts`.
