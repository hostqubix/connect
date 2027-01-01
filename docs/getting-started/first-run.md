# First Run

After running `connect start`, open `http://127.0.0.1:3080`.

1. Connect initializes its SQLite database in WAL mode and generates a 256-bit AES-GCM master key outside SQLite.
2. Complete the initial setup screen to configure your local administrator account, theme, and optional encryption recovery key backup.
3. Run `connect status` at any time to confirm Web, Worker, Gateway, database integrity, and queue health.

## Data Ownership

User data is stored outside the npm package directory. See [Data Directories](../configuration/data-directories.md).
