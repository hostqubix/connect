# Default Configuration Reference

> Auto-generated from `src/config/constants.ts`. Run `connect docs generate --configuration` to refresh.

## Network Defaults

| Setting | Default | Environment Variable |
|---|---|---|
| Bind Host | `127.0.0.1` | `HOSTQUBIX_HOST` |
| Web Dashboard Port | `3080` | `HOSTQUBIX_WEB_PORT` |
| Gateway Proxy Port | `9080` | `HOSTQUBIX_GATEWAY_PORT` |

## Default Log Retention Policies (Days)

| Category | Retention (Days) |
|---|---|
| `cloudflare_api_logs` | 30 |
| `api_request_attempts` | 30 |
| `traffic_metadata` | 30 |
| `traffic_request_payloads` | 7 |
| `traffic_response_payloads` | 7 |
| `health_check_results` | 30 |
| `health_check_payloads` | 7 |
| `health_incidents` | 365 |
| `traffic_aggregates` | 365 |
| `synchronization_logs` | 30 |
| `application_logs` | 30 |
| `connector_logs` | 14 |
| `process_logs` | 14 |
| `installation_logs` | 90 |
| `authentication_logs` | 90 |
| `security_logs` | 180 |
| `audit_logs` | 365 |
| `mail_messages` | 30 |
