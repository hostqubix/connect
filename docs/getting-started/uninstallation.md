# Uninstall HostQubix Connect

HostQubix Connect can be uninstalled cleanly on macOS, Windows, and Linux. By default, uninstalling **preserves** your local data directory (SQLite database, encryption keys, encrypted credentials, backups, and settings) and **never** deletes your development project source code, remote Cloudflare resources, or Node.js/npm.

## Recommended Automated Uninstall

### Preview what will be removed

```bash
connect uninstall --dry-run
```

### Uninstall while preserving user data (default)

```bash
connect uninstall
```

Or explicitly:

```bash
connect uninstall --keep-data
```

This stops the runtime supervisor, removes any installed native user/system services you have permission to remove, and runs a detached Node.js uninstaller to execute `npm uninstall -g @hostqubix/connect`.

### Uninstall and permanently delete all local Connect data

```bash
connect uninstall --purge-data
```

You will be prompted to confirm before the Connect data directory is permanently deleted. To reset only configuration or database state without uninstalling Connect, use:

```bash
connect reset --configuration --dry-run
connect reset --database --dry-run
connect reset --all --dry-run
```

---

## Manual Uninstall Fallback

If the `connect` command is unavailable or an update was interrupted, use the exact platform commands below.

### macOS

1. Stop and unload the user LaunchAgent (if installed):

```bash
launchctl bootout gui/$(id -u)/com.hostqubix.connect 2>/dev/null || true
rm -f ~/Library/LaunchAgents/com.hostqubix.connect.plist
```

If you installed a system-wide LaunchDaemon:

```bash
sudo launchctl bootout system/com.hostqubix.connect 2>/dev/null || true
sudo rm -f /Library/LaunchDaemons/com.hostqubix.connect.plist
```

2. Uninstall the global npm package:

```bash
npm uninstall -g @hostqubix/connect
```

3. *(Optional — permanently deletes DB, keys, and backups)* Remove local data:

```bash
rm -rf ~/Library/Application\ Support/Connect
# Legacy directory (if upgrading from an older installation):
rm -rf ~/Library/Application\ Support/HostQubix/Connect
```

### Linux

1. Stop, disable, and remove the user `systemd` unit (if installed):

```bash
systemctl --user disable --now hostqubix-connect.service 2>/dev/null || true
rm -f ~/.config/systemd/user/hostqubix-connect.service
systemctl --user daemon-reload 2>/dev/null || true
```

If you installed a system-wide `systemd` unit:

```bash
sudo systemctl disable --now hostqubix-connect.service 2>/dev/null || true
sudo rm -f /etc/systemd/system/hostqubix-connect.service
sudo systemctl daemon-reload 2>/dev/null || true
```

2. Uninstall the global npm package:

```bash
npm uninstall -g @hostqubix/connect
```

3. *(Optional — permanently deletes DB, keys, and backups)* Remove local data:

```bash
rm -rf "${XDG_DATA_HOME:-$HOME/.local/share}/connect"
# Legacy directory (if upgrading from an older installation):
rm -rf "${XDG_DATA_HOME:-$HOME/.local/share}/hostqubix-connect"
```

### Windows (PowerShell)

1. Remove the scheduled task / service (if installed):

```powershell
schtasks /Delete /TN "HostQubixConnect" /F
```

If you installed a system Windows Service via WinSW:

```powershell
sc.exe stop HostQubixConnect
sc.exe delete HostQubixConnect
```

2. Uninstall the global npm package:

```powershell
npm uninstall -g @hostqubix/connect
```

3. *(Optional — permanently deletes DB, keys, and backups)* Remove local data:

```powershell
Remove-Item -Recurse -Force "$env:LOCALAPPDATA\Connect"
# Legacy directory (if upgrading from an older installation):
Remove-Item -Recurse -Force "$env:LOCALAPPDATA\HostQubix\Connect"
```

---

## Verify Removal

Confirm the global binary and package are gone:

```bash
npm list -g @hostqubix/connect
which connect   # macOS / Linux (should report not found)
where connect   # Windows (should report not found)
```

## What Is Never Deleted

- Your actual project source directories.
- Remote Cloudflare tunnels, DNS records, or zones.
- Node.js, npm, or unrelated global npm packages.
