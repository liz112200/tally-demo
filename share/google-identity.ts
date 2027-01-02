import 'server-only';
import { createRemoteJWKSet, jwtVerify } from 'jose';

const keys = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'), {
  timeoutDuration: 5000,
});

export function googleClientId() {
  const id = process.env.PORTAL_GOOGLE_CLIENT_ID?.trim();
  return process.env.VERCEL_ENV !== 'preview' &&
    id &&
    /^\d+-[a-z0-9]+\.apps\.googleusercontent\.com$/i.test(id)
    ? id
    : undefined;
}

export async function googleIdentity(credential: string, clientId: string) {
  if (typeof credential !== 'string' || credential.length > 8192) return;
  const { payload } = await jwtVerify(credential, keys, {
    algorithms: ['RS256'],
    audience: clientId,
    issuer: ['accounts.google.com', 'https://accounts.google.com'],
    requiredClaims: ['sub', 'exp', 'iat', 'nonce'],
    maxTokenAge: 300,
  });
  const { email, email_verified, hd, sub, nonce, azp } = payload;
  if (
    typeof email !== 'string' ||
    email_verified !== true ||
    typeof sub !== 'string' ||
    !sub ||
    typeof nonce !== 'string' ||
    !nonce ||
    (azp !== undefined && azp !== clientId)
  )
    return;
  // Third-party Google accounts can retain a stale verified address.
  if (!email.toLowerCase().endsWith('@gmail.com') && !(typeof hd === 'string' && hd)) return;
  return { email: email.toLowerCase(), sub, nonce };
}
