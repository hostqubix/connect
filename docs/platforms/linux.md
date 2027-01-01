# Linux

- **Data directory:** `${XDG_DATA_HOME:-$HOME/.local/share}/connect`
- **User service:** `~/.config/systemd/user/hostqubix-connect.service`
- **System service:** `/etc/systemd/system/hostqubix-connect.service`
- **Lingering:** Connect detects `loginctl` lingering state and never enables it silently.
- **Port discovery:** `ss -tlnp`
