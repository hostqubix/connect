# System Boot vs User Login

User-level services (`--user`, default) start when you sign in. System-level services (`--system`) start before login and require elevated privileges.

```bash
connect service status
connect service doctor
```
