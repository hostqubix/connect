import { describe, expect, it } from 'vitest';
import {
  escapeSqlLikePattern,
  isAllowedLocalHostHeader,
  isSafeRedirectOrigin,
  validateOutboundUrl,
} from '@/server/security/validation';
import { redactStringSecrets } from '@/server/security/redaction';

describe('Security regression suite', () => {
  it('prevents DNS rebinding / malicious Host and Origin headers', () => {
    expect(isAllowedLocalHostHeader('attacker.com:3080')).toBe(false);
    expect(isAllowedLocalHostHeader('127.0.0.1.attacker.com')).toBe(false);
    expect(isSafeRedirectOrigin('https://evil.example', '127.0.0.1:3080')).toBe(false);
    expect(isSafeRedirectOrigin('http://127.0.0.1:3080', '127.0.0.1:3080')).toBe(true);
  });

  it('escapes SQL LIKE wildcards safely', () => {
    expect(escapeSqlLikePattern('100%_test\\x')).toBe('100\\%\\_test\\\\x');
  });

  it('strips PEM private keys and JWTs from free-form log strings', () => {
    const sample =
      'Error with key -----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA\n-----END RSA PRIVATE KEY----- and jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U';
    const sanitized = redactStringSecrets(sample);
    expect(sanitized).not.toContain('MIIEowIBAAKCAQEA');
    expect(sanitized).not.toContain('dozjgNryP4J3jVmNHl0w5N');
    expect(sanitized).toContain('[REDACTED]');
  });

  it('blocks file:// and javascript: protocols in outbound URL validation', async () => {
    await expect(validateOutboundUrl('file:///etc/passwd')).rejects.toThrow();
    await expect(validateOutboundUrl('javascript:alert(1)')).rejects.toThrow();
    await expect(validateOutboundUrl('http://metadata.google.internal/computeMetadata/v1/')).rejects.toThrow();
  });
});
