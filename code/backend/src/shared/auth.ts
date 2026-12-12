import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { ActorContext, UserRole } from './audit.ts';

const DEV_FALLBACK_SECRET = 'dev-eimps-auth-hmac-secret-local-ha';

export function resolveAuthSecret(override?: string): string {
  const configured = override ?? process.env.EIMPS_AUTH_SECRET;
  if (configured && configured.trim().length >= 16 && configured !== DEV_FALLBACK_SECRET) {
    return configured.trim();
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error('EIMPS_AUTH_SECRET_REQUIRED_IN_PRODUCTION');
  }
  return configured?.trim() || DEV_FALLBACK_SECRET;
}

export function hashCredential(plain: string): string {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(plain, salt, 32).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyCredential(plain: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const actualBuf = scryptSync(plain, salt, 32);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return timingSafeEqual(actualBuf, expectedBuf);
}

export interface StoredCredential {
  userId: string;
  role: UserRole;
  secretHash: string;
}

/**
 * Verifies user credentials (password/PIN) before issuing Bearer tokens (AUD-CODE-007).
 */
export class AuthService {
  private readonly credentials = new Map<string, StoredCredential>();

  private key(userId: string, role: UserRole): string {
    return `${role}:${userId}`;
  }

  registerCredential(userId: string, role: UserRole, plainCredential: string): void {
    if (!plainCredential || plainCredential.length < 4) {
      throw new Error('CREDENTIAL_TOO_SHORT');
    }
    this.credentials.set(this.key(userId, role), {
      userId,
      role,
      secretHash: hashCredential(plainCredential),
    });
  }

  verifyCredentials(userId: string, role: UserRole, plainCredential: string | undefined): boolean {
    if (!plainCredential) return false;
    const record = this.credentials.get(this.key(userId, role));
    if (!record) return false;
    return verifyCredential(plainCredential, record.secretHash);
  }
}

export interface AuthTokenClaims {
  sub: string;
  role: UserRole;
  deviceId?: string;
  exp: number;
}

export function issueAuthToken(actor: ActorContext, ttlSeconds = 3600, secret?: string): string {
  const signingKey = resolveAuthSecret(secret);
  const claims: AuthTokenClaims = {
    sub: actor.userId,
    role: actor.role,
    deviceId: actor.deviceId,
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const payloadB64 = Buffer.from(JSON.stringify(claims), 'utf8').toString('base64url');
  const sig = createHmac('sha256', signingKey).update(payloadB64).digest('base64url');
  return `${payloadB64}.${sig}`;
}

export function verifyBearerHeader(authHeader: string | undefined, secret?: string): ActorContext {
  const signingKey = resolveAuthSecret(secret);
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    const err = new Error('UNAUTHORIZED: Missing Bearer token');
    (err as Error & { statusCode?: number }).statusCode = 401;
    throw err;
  }
  const token = authHeader.slice('Bearer '.length).trim();
  const dot = token.indexOf('.');
  if (dot <= 0) {
    const err = new Error('UNAUTHORIZED: Malformed token');
    (err as Error & { statusCode?: number }).statusCode = 401;
    throw err;
  }
  const payloadB64 = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expectedSig = createHmac('sha256', signingKey).update(payloadB64).digest('base64url');
  if (sig.length !== expectedSig.length || !timingSafeEqual(Buffer.from(sig), Buffer.from(expectedSig))) {
    const err = new Error('UNAUTHORIZED: Invalid token signature');
    (err as Error & { statusCode?: number }).statusCode = 401;
    throw err;
  }
  const claims = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as AuthTokenClaims;
  if (!claims.sub || !claims.role || claims.exp < Math.floor(Date.now() / 1000)) {
    const err = new Error('UNAUTHORIZED: Token expired');
    (err as Error & { statusCode?: number }).statusCode = 401;
    throw err;
  }
  return {
    userId: claims.sub,
    role: claims.role,
    deviceId: claims.deviceId,
  };
}
