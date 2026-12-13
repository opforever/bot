import crypto from 'node:crypto';
import type { BotState } from './types.js';

const RUNTIME_FALLBACK_KEY = crypto.randomBytes(32).toString('hex');
const SCRYPT_KEYLEN = 64;
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILED_LOGINS = 10;

const failedLoginAttempts = new Map<string, { count: number; resetAtMs: number }>();

function scryptAsync(password: string, saltHex: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(
      password,
      Buffer.from(saltHex, 'hex'),
      SCRYPT_KEYLEN,
      { N: 16384, r: 8, p: 1 },
      (err, derivedKey) => {
        if (err) reject(err);
        else resolve(derivedKey);
      },
    );
  });
}

export async function hashAdminPassword(password: string): Promise<string> {
  const saltHex = crypto.randomBytes(16).toString('hex');
  const derived = await scryptAsync(password, saltHex);
  return `scrypt$${saltHex}$${derived.toString('hex')}`;
}

export async function verifyAdminPasswordHash(
  password: string,
  storedHash: string,
): Promise<boolean> {
  if (!storedHash || typeof storedHash !== 'string') return false;
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, saltHex, expectedHex] = parts;
  if (!/^[0-9a-f]+$/i.test(saltHex) || !/^[0-9a-f]+$/i.test(expectedHex)) {
    return false;
  }
  try {
    const derived = await scryptAsync(password, saltHex);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function verifyConstantTimePassword(input: string, expected: string): boolean {
  const inputDigest = crypto.createHash('sha256').update(input, 'utf8').digest();
  const expectedDigest = crypto.createHash('sha256').update(expected, 'utf8').digest();
  return crypto.timingSafeEqual(inputDigest, expectedDigest);
}

export interface AdminAuthConfig {
  source: 'env' | 'state' | 'none';
  configured: boolean;
  needsSetup: boolean;
  fingerprint: string;
}

export function resolveAdminAuthConfig(
  state: BotState,
  env: Record<string, string | undefined> = process.env,
): AdminAuthConfig {
  const envPass = env.ADMIN_ACCESS_PASSWORD?.trim();
  if (envPass) {
    return {
      source: 'env',
      configured: true,
      needsSetup: false,
      fingerprint: crypto.createHash('sha256').update(`env:${envPass}`).digest('hex').slice(0, 16),
    };
  }

  const stateHash = state.adminPasswordHash?.trim();
  if (stateHash && stateHash.startsWith('scrypt$')) {
    return {
      source: 'state',
      configured: true,
      needsSetup: false,
      fingerprint: crypto.createHash('sha256').update(`state:${stateHash}`).digest('hex').slice(0, 16),
    };
  }

  return {
    source: 'none',
    configured: false,
    needsSetup: true,
    fingerprint: 'unclaimed',
  };
}

export async function verifyAdminCredential(
  password: string,
  state: BotState,
  env: Record<string, string | undefined> = process.env,
): Promise<boolean> {
  const cfg = resolveAdminAuthConfig(state, env);
  if (cfg.source === 'env') {
    const envPass = env.ADMIN_ACCESS_PASSWORD?.trim() || '';
    return verifyConstantTimePassword(password, envPass);
  }
  if (cfg.source === 'state' && state.adminPasswordHash) {
    return verifyAdminPasswordHash(password, state.adminPasswordHash);
  }
  return false;
}

function getSigningKey(
  state: BotState,
  env: Record<string, string | undefined> = process.env,
): Buffer {
  const seedMaterial =
    env.SESSION_SECRET?.trim() ||
    env.ADMIN_ACCESS_PASSWORD?.trim() ||
    env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    env.DISCORD_BOT_TOKEN?.trim() ||
    state.adminPasswordHash?.trim() ||
    RUNTIME_FALLBACK_KEY;
  return crypto
    .createHmac('sha256', 'veilguard-admin-session-v1')
    .update(seedMaterial, 'utf8')
    .digest();
}

export function issueAdminSessionToken(
  state: BotState,
  env: Record<string, string | undefined> = process.env,
  nowMs: number = Date.now(),
): string {
  const cfg = resolveAdminAuthConfig(state, env);
  const payload = {
    sub: 'admin',
    iat: nowMs,
    exp: nowMs + SESSION_TTL_MS,
    ver: cfg.fingerprint,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sigB64 = crypto
    .createHmac('sha256', getSigningKey(state, env))
    .update(payloadB64, 'utf8')
    .digest('base64url');
  return `${payloadB64}.${sigB64}`;
}

export function verifyAdminSessionToken(
  token: string | undefined,
  state: BotState,
  env: Record<string, string | undefined> = process.env,
  nowMs: number = Date.now(),
): boolean {
  if (!token || typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return false;

  try {
    const expectedSig = crypto
      .createHmac('sha256', getSigningKey(state, env))
      .update(payloadB64, 'utf8')
      .digest();
    const providedSig = Buffer.from(sigB64, 'base64url');
    if (expectedSig.length !== providedSig.length) return false;
    if (!crypto.timingSafeEqual(expectedSig, providedSig)) return false;

    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      sub?: string;
      exp?: number;
      ver?: string;
    };
    const cfg = resolveAdminAuthConfig(state, env);
    if (!cfg.configured) return false;
    if (payload.sub !== 'admin') return false;
    if (typeof payload.exp !== 'number' || payload.exp <= nowMs) return false;
    if (payload.ver !== cfg.fingerprint) return false;
    return true;
  } catch {
    return false;
  }
}

export function extractBearerToken(authHeader?: string): string | undefined {
  if (!authHeader || typeof authHeader !== 'string') return undefined;
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  return match?.[1]?.trim() || undefined;
}

export function stripSensitiveStateFields(state: BotState): BotState {
  if (!('adminPasswordHash' in state)) return state;
  const { adminPasswordHash: _omitted, ...safe } = state;
  return safe;
}

export function checkLoginRateLimit(
  clientKey: string,
  nowMs: number = Date.now(),
): { allowed: boolean; retryAfterSec: number } {
  const entry = failedLoginAttempts.get(clientKey);
  if (!entry) return { allowed: true, retryAfterSec: 0 };
  if (nowMs >= entry.resetAtMs) {
    failedLoginAttempts.delete(clientKey);
    return { allowed: true, retryAfterSec: 0 };
  }
  if (entry.count >= MAX_FAILED_LOGINS) {
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil((entry.resetAtMs - nowMs) / 1000)),
    };
  }
  return { allowed: true, retryAfterSec: 0 };
}

export function recordFailedLogin(clientKey: string, nowMs: number = Date.now()): void {
  const existing = failedLoginAttempts.get(clientKey);
  if (!existing || nowMs >= existing.resetAtMs) {
    failedLoginAttempts.set(clientKey, { count: 1, resetAtMs: nowMs + LOGIN_WINDOW_MS });
    return;
  }
  existing.count += 1;
}

export function clearFailedLogins(clientKey: string): void {
  failedLoginAttempts.delete(clientKey);
}
