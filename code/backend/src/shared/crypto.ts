import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';

const DEFAULT_AES_KEY = createHash('sha256')
  .update(process.env.EIMPS_CREDENTIAL_KEY ?? 'dev-32-byte-aes-key-for-local-ha!')
  .digest();

const DEFAULT_HMAC_KEY = process.env.EIMPS_QR_HMAC_KEY ?? 'dev-qr-hmac-secret-local-ha';

export function sha256Hex(input: string | Buffer): string {
  return createHash('sha256').update(input).digest('hex');
}

export function signHmacHex(payload: string, secret: string = DEFAULT_HMAC_KEY): string {
  return createHmac('sha256', secret).update(payload).digest('hex').slice(0, 16);
}

export function verifyHmacHex(payload: string, signatureHex: string, secret: string = DEFAULT_HMAC_KEY): boolean {
  const expected = signHmacHex(payload, secret);
  if (expected.length !== signatureHex.length) return false;
  return timingSafeEqual(Buffer.from(expected), Buffer.from(signatureHex));
}

export function encryptSecretJson(data: Record<string, string>, key: Buffer = DEFAULT_AES_KEY): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(data), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, ciphertext]).toString('base64');
}

export function decryptSecretJson(encoded: string, key: Buffer = DEFAULT_AES_KEY): Record<string, string> {
  const raw = Buffer.from(encoded, 'base64');
  const iv = raw.subarray(0, 12);
  const tag = raw.subarray(12, 28);
  const ciphertext = raw.subarray(28);
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  return JSON.parse(plain) as Record<string, string>;
}

/**
 * 64-bit hex perceptual hash Hamming distance (for ReceiptImage re-photo detection).
 */
export function perceptualHashHamming(hashA: string, hashB: string): number {
  if (hashA.length !== 16 || hashB.length !== 16) return 64;
  let x = BigInt(`0x${hashA}`) ^ BigInt(`0x${hashB}`);
  let dist = 0;
  while (x > 0n) {
    dist += Number(x & 1n);
    x >>= 1n;
  }
  return dist;
}

/**
 * SSRF guard for OFFICIAL_RECEIPT_LOOKUP (INV-4).
 */
export function assertAllowListedExternalUrl(rawUrl: string, allowListedHosts: string[]): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('SSRF_BLOCKED: Invalid URL');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('SSRF_BLOCKED: Only HTTPS endpoints allowed');
  }
  const host = parsed.hostname.toLowerCase();
  if (isPrivateOrLoopbackHost(host)) {
    throw new Error(`SSRF_BLOCKED: Private or loopback host rejected (${host})`);
  }
  if (!allowListedHosts.map((h) => h.toLowerCase()).includes(host)) {
    throw new Error(`SSRF_BLOCKED: Host not in allow-list (${host})`);
  }
  return parsed;
}

function isPrivateOrLoopbackHost(host: string): boolean {
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return true;
  const ipVer = isIP(host);
  if (ipVer === 4) {
    const parts = host.split('.').map(Number);
    if (parts[0] === 127 || parts[0] === 10 || parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
  }
  if (ipVer === 6 && (host === '::1' || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80'))) {
    return true;
  }
  return false;
}

export function validateImageMagicBytes(buf: Buffer): 'image/jpeg' | 'image/png' | 'image/webp' {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
    return 'image/webp';
  }
  throw new Error('SECURITY_QUARANTINE: Invalid image magic bytes');
}
