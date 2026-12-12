import { createHash, createHmac, randomBytes, timingSafeEqual } from 'crypto';

export const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

export const hmacBase64Url = (secret: string, value: string) =>
  createHmac('sha256', secret).update(value).digest('base64url');

export const safeEqual = (a: string, b: string) => {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
};

export const randomId = (bytes = 16) => randomBytes(bytes).toString('hex');

/** Small signed session token for the student app: base64url(payload).signature */
export function signSession(secret: string, studentId: string, expiresAt: Date): string {
  const payload = Buffer.from(JSON.stringify({ sid: studentId, exp: expiresAt.getTime() })).toString('base64url');
  return `${payload}.${hmacBase64Url(secret, `session:${payload}`)}`;
}

export function verifySession(secret: string, token: string, now: Date): string | null {
  const [payload, sig] = token.split('.');
  if (!payload || !sig || !safeEqual(sig, hmacBase64Url(secret, `session:${payload}`))) return null;
  try {
    const { sid, exp } = JSON.parse(Buffer.from(payload, 'base64url').toString());
    return typeof sid === 'string' && exp > now.getTime() ? sid : null;
  } catch {
    return null;
  }
}
