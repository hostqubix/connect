# Windows

- **Data directory:** `%LOCALAPPDATA%\Connect` (or `CONNECT_HOME`)
- **User service:** Task Scheduler (`HostQubixConnect`, starts on logon)
- **System service:** Windows Service via WinSW XML configuration
- **Port discovery:** `netstat -ano -p TCP`

```powershell
npm install -g @hostqubix/connect
connect doctor
connect service install --user --enable --start
```
