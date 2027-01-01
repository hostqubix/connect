# WSL (Windows Subsystem for Linux)

Connect detects WSL automatically via `WSL_DISTRO_NAME`, `WSL_INTEROP`, and `/proc/version`.

- If systemd is enabled in `/etc/wsl.conf`, user systemd units work normally.
- If systemd is unavailable, use `connect start --background --no-browser`.
