import { CloudflareApiError } from './client';

export interface ActionableCloudflareError {
  operation: string;
  httpStatus: number | null;
  cloudflareCode: string | null;
  providerMessage: string;
  affectedAccount?: string | null;
  affectedDomain?: string | null;
  missingPermission?: string | null;
  recommendedAction: string;
  apiLogId?: string | null;
  summary: string;
}

export function formatActionableCloudflareError(
  err: unknown,
  context: {
    operation: string;
    accountName?: string | null;
    domainName?: string | null;
  },
): ActionableCloudflareError {
  if (err instanceof CloudflareApiError) {
    const cfCode = err.cfErrors[0]?.code ? `CF_${err.cfErrors[0].code}` : err.code;
    const status = err.statusCode;
    const isDnsOp = context.operation.startsWith('dns_records.');
    const isTunnelOp = context.operation.startsWith('tunnels.');

    let missingPermission: string | null = null;
    let recommendedAction =
      'Review the Cloudflare API log details and verify your connection credentials.';

    if (status === 401) {
      recommendedAction =
        'Your Cloudflare API token or OAuth session is invalid or expired. Reconnect Cloudflare under Cloudflare → Accounts & Auth with a fresh valid token.';
    } else if (status === 403 || cfCode === 'CF_10000' || cfCode === 'CF_9109') {
      if (isDnsOp) {
        missingPermission = 'Zone → DNS → Edit';
        recommendedAction =
          `Your Cloudflare token does not have permission to modify DNS records${context.domainName ? ` for "${context.domainName}"` : ''}. ` +
          'Edit your API token in Cloudflare Dashboard → My Profile → API Tokens and grant: Zone → DNS → Edit (and Zone → Zone → Read) for the affected zone, then reconnect or click "Retry DNS Record".';
      } else if (isTunnelOp) {
        missingPermission = 'Account → Cloudflare Tunnel → Edit';
        recommendedAction =
          `Your Cloudflare token lacks permission to manage tunnels${context.accountName ? ` in account "${context.accountName}"` : ''}. ` +
          'Grant Account → Cloudflare Tunnel → Edit in Cloudflare Dashboard → My Profile → API Tokens.';
      } else {
        recommendedAction =
          'Your Cloudflare credential lacks the required permission scope for this operation. Update token permissions and synchronize again.';
      }
    } else if (status === 429 || err.isRateLimited) {
      recommendedAction =
        'Cloudflare rate limit reached. Wait a minute before retrying this operation.';
    } else if (cfCode === 'CF_1022' || err.message.toLowerCase().includes('active connections')) {
      recommendedAction =
        'Active cloudflared connector connections are still registered on Cloudflare. Stop all running replicas for this tunnel (or wait a few seconds for disconnecting replicas to close), then retry deletion.';
    } else if (cfCode === 'CF_81053' || cfCode === 'CF_81057') {
      recommendedAction =
        'A conflicting DNS record already exists for this hostname. Inspect existing records under Cloudflare → Domains & DNS before retrying.';
    }

    const parts = [
      `Operation "${context.operation}" failed`,
      status ? `(HTTP ${status}` : '(',
      cfCode ? `code ${cfCode})` : ')',
      `— ${err.message}.`,
    ];
    if (missingPermission) {
      parts.push(`Required permission: ${missingPermission}.`);
    }
    if (context.accountName) parts.push(`Account: ${context.accountName}.`);
    if (context.domainName) parts.push(`Domain: ${context.domainName}.`);
    if (err.apiRequestLogId) parts.push(`API Log ID: ${err.apiRequestLogId}.`);

    return {
      operation: context.operation,
      httpStatus: status,
      cloudflareCode: cfCode,
      providerMessage: err.message,
      affectedAccount: context.accountName ?? null,
      affectedDomain: context.domainName ?? null,
      missingPermission,
      recommendedAction,
      apiLogId: err.apiRequestLogId ?? null,
      summary: `${parts.join(' ')} ${recommendedAction}`.replace(/\s+/g, ' ').trim(),
    };
  }

  const msg = err instanceof Error ? err.message : String(err);
  return {
    operation: context.operation,
    httpStatus: null,
    cloudflareCode: null,
    providerMessage: msg,
    affectedAccount: context.accountName ?? null,
    affectedDomain: context.domainName ?? null,
    recommendedAction: 'Check network connectivity and inspect application logs.',
    summary: `Operation "${context.operation}" failed: ${msg}`,
  };
}
