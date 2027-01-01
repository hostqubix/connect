# Uninstallation

Stop Connect and remove native service registration while preserving your local database, configuration, and backups:

```bash
connect uninstall
npm uninstall -g @hostqubix/connect
```

To also delete all local Connect data (requires explicit confirmation):

```bash
connect uninstall --purge-data
```
