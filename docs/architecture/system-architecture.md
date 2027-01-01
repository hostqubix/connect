# System Architecture

Three-process architecture with SQLite WAL persistence:

```mermaid
flowchart TD
  OS["OS Service Manager"] --> SUP["Runtime Supervisor"]
  SUP --> WEB["connect-web (127.0.0.1:3080)"]
  SUP --> WRK["connect-worker"]
  SUP --> GW["connect-gateway (127.0.0.1:9080)"]
  WEB --> DB["SQLite (WAL)"]
  WRK --> DB
  GW --> DB
```
