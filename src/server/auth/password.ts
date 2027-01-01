import { hash, verify } from '@node-rs/argon2';

// Algorithm.Argon2id === 2 in @node-rs/argon2 (literal avoids ambient const enum error under isolatedModules)
const ARGON2_OPTIONS = {
  algorithm: 2,
  memoryCost: 19456, // 19 MiB (OWASP recommended baseline for Argon2id)
  timeCost: 2,
  parallelism: 1,
};

export async function hashPassword(password: string): Promise<string> {
  if (!password || password.length < 8) {
    throw new Error('Password must be at least 8 characters long.');
  }
  return hash(password, ARGON2_OPTIONS);
}

export async function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  if (!passwordHash || !password) return false;
  try {
    return await verify(passwordHash, password, ARGON2_OPTIONS);
  } catch {
    return false;
  }
}

export function validatePasswordStrength(password: string): { ok: boolean; error?: string } {
  if (password.length < 10) {
    return { ok: false, error: 'Password must be at least 10 characters long.' };
  }
  if (password.length > 256) {
    return { ok: false, error: 'Password cannot exceed 256 characters.' };
  }
  const hasUpper = /[A-Z]/.test(password);
  const hasLower = /[a-z]/.test(password);
  const hasDigit = /\d/.test(password);
  const hasSpecial = /[^A-Za-z0-9]/.test(password);
  const categories = [hasUpper, hasLower, hasDigit, hasSpecial].filter(Boolean).length;
  if (categories < 3) {
    return {
      ok: false,
      error: 'Password must include at least 3 of: uppercase, lowercase, numbers, or symbols.',
    };
  }
  return { ok: true };
}
