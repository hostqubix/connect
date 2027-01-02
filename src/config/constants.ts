import { getInstalledVersion } from './version';

export const APP_NAME = 'Connect';
export const APP_VERSION = getInstalledVersion();
export const DEFAULT_HOST = '127.0.0.1';
export const DEFAULT_WEB_PORT = 3080;
export const DEFAULT_GATEWAY_PORT = 9080;
export const DEFAULT_MAIL_PORT = 1025;
export const SESSION_COOKIE_NAME = 'hqx_session';
export const CSRF_COOKIE_NAME = 'hqx_csrf';
export const CSRF_HEADER_NAME = 'x-hqx-csrf-token';
export const REDACTION_MARKER = '[REDACTED]';

export const SESSION_TTL_HOURS = 24;
export const SESSION_REMEMBER_TTL_DAYS = 30;

export const DEFAULT_CAPTURE_LIMIT_BYTES = 64 * 1024; // 64 KiB
export const MAX_CAPTURE_LIMIT_BYTES = 1024 * 1024; // 1 MiB
export const DEFAULT_API_LOG_BODY_LIMIT_BYTES = 64 * 1024;

export const CLOUDFLARE_API_BASE_URL =
  process.env.CLOUDFLARE_API_BASE_URL || 'https://api.cloudflare.com/client/v4';
export const CLOUDFLARE_OAUTH_AUTH_URL = 'https://dash.cloudflare.com/oauth2/auth';
export const CLOUDFLARE_OAUTH_TOKEN_URL = 'https://dash.cloudflare.com/oauth2/token';
export const CLOUDFLARE_OAUTH_JWKS_URL = 'https://dash.cloudflare.com/.well-known/jwks.json';
export const CLOUDFLARE_OAUTH_OPENID_URL =
  'https://dash.cloudflare.com/.well-known/openid-configuration';

export const SYNC_INTERVALS_SECONDS = {
  tunnelStatus: 60,
  connectorStatus: 60,
  tunnelConfigs: 300,
  dnsRecords: 300,
  privateRoutes: 300,
  accounts: 900,
  zones: 900,
  virtualNetworks: 900,
  accessResources: 900,
  fullReconciliation: 3600,
} as const;

export const DEFAULT_RETENTION_DAYS = {
  cloudflare_api_logs: 30,
  api_request_attempts: 30,
  traffic_metadata: 30,
  traffic_request_payloads: 7,
  traffic_response_payloads: 7,
  health_check_results: 30,
  health_check_payloads: 7,
  health_incidents: 365,
  traffic_aggregates: 365,
  synchronization_logs: 30,
  application_logs: 30,
  connector_logs: 14,
  process_logs: 14,
  installation_logs: 90,
  authentication_logs: 90,
  security_logs: 180,
  audit_logs: 365,
  mail_messages: 30,
} as const;

export const PERMISSIONS = [
  'credentials.manage',
  'cloudflare.accounts.manage',
  'cloudflare.tunnels.manage',
  'cloudflare.dns.manage',
  'projects.execute',
  'processes.manage',
  'traffic.metadata.view',
  'traffic.payload.request.view',
  'traffic.payload.response.view',
  'logs.export',
  'logs.delete',
  'monitoring.manage',
  'backups.manage',
  'settings.manage',
  'users.manage',
  'app.reset',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export const ROLE_PERMISSIONS = {
  owner: [...PERMISSIONS],
  administrator: PERMISSIONS.filter((p) => p !== 'app.reset'),
  viewer: ['traffic.metadata.view'] as Permission[],
} as const;

export type RoleName = keyof typeof ROLE_PERMISSIONS;

export const SENSITIVE_HEADER_NAMES = [
  'authorization',
  'proxy-authorization',
  'cookie',
  'set-cookie',
  'x-api-key',
  'x-auth-key',
  'x-auth-email',
  'x-auth-token',
  'x-access-token',
  'x-csrf-token',
  'x-hqx-csrf-token',
  'cf-access-jwt-assertion',
  'cf-access-client-secret',
  'x-amz-security-token',
  'x-webhook-signature',
  'stripe-signature',
  'x-hub-signature-256',
] as const;

export const SENSITIVE_FIELD_PATTERNS = [
  /password/i,
  /passwd/i,
  /secret/i,
  /token/i,
  /api[_-]?key/i,
  /authorization/i,
  /cookie/i,
  /credential/i,
  /private[_-]?key/i,
  /encryption[_-]?key/i,
  /recovery[_-]?code/i,
  /code[_-]?verifier/i,
  /auth(orization)?[_-]?code/i,
  /session[_-]?id/i,
  /^(otp|totp|mfa|pin)$/i,
  /card[_-]?number/i,
  /^(cvv|cvc|pan|ssn)$/i,
  /jwt[_-]?assertion/i,
] as const;

export const EXCLUDED_BODY_CAPTURE_PATH_PATTERNS = [
  /\/(login|signin|sign-in|logout|register|signup|sign-up)(\/|$)/i,
  /\/(oauth|oauth2|token|authorize|auth\/callback)(\/|$)/i,
  /\/(password|forgot-password|reset-password|change-password)(\/|$)/i,
  /\/(mfa|2fa|totp|verify-otp|recovery)(\/|$)/i,
  /\/(payment|checkout|billing|card|stripe\/payment_intents)(\/|$)/i,
] as const;
