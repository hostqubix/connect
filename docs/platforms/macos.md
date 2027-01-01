# macOS

- **Data directory:** `~/Library/Application Support/Connect` (auto-detects legacy `HostQubix/Connect`)
- **User service:** LaunchAgent at `~/Library/LaunchAgents/com.hostqubix.connect.plist`
- **System service:** LaunchDaemon at `/Library/LaunchDaemons/com.hostqubix.connect.plist`
- **Architectures:** Intel (x64) and Apple Silicon (ARM64)
- **Port discovery:** `lsof -iTCP -sTCP:LISTEN -P -n`
