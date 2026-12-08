import {createRemoteJWKSet, customFetch, decodeProtectedHeader, jwtVerify} from 'jose';

// Server-only boundary. projectId and ownerUid must come from Atlas-owned
// configuration, never a request, decoded token, email address, or display name.
// This module does not issue sessions. The account endpoint must also check the
// link's current revocation state on every session use.
export const GOOGLE_TOKEN_KEYS = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
export const OWNER_ONLY_MESSAGE = "Atlas sign-in is open to the owner's account while we prove it";
const messages = {
  IDENTITY_NOT_CONFIGURED: 'Second Look sign-in is not connected yet.',
  IDENTITY_UNAVAILABLE: 'Second Look sign-in could not be checked. Please try again.',
  IDENTITY_INVALID: 'This sign-in could not be verified. Sign in with Second Look again.',
  ACCOUNT_NOT_ALLOWED: OWNER_ONLY_MESSAGE,
};
export class IdentityError extends Error {
  constructor(code) { super(messages[code]); this.name = 'IdentityError'; this.code = code; }
}
const invalid = () => { throw new IdentityError('IDENTITY_INVALID'); };

export function createFirebaseVerifier({projectId, ownerUid, fetchImpl = globalThis.fetch, now = () => new Date()} = {}) {
  // No default issuer, wildcard account, email-based match, or local identity.
  if (typeof projectId !== 'string' || !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(projectId) ||
      typeof ownerUid !== 'string' || !ownerUid.trim() || ownerUid.length > 128) {
    throw new IdentityError('IDENTITY_NOT_CONFIGURED');
  }
  const issuer = 'https://securetoken.google.com/' + projectId;
  const keys = createRemoteJWKSet(new URL(GOOGLE_TOKEN_KEYS), {
    timeoutDuration: 5000, cooldownDuration: 30000, cacheMaxAge: 300000,
    [customFetch]: async (url, options) => {
      try {
        // The token cannot supply a key URL. Do not follow a keys-host redirect.
        if (url !== GOOGLE_TOKEN_KEYS) throw new Error('Unexpected key source');
        const response = await fetchImpl(url, {...options, redirect: 'error', credentials: 'omit'});
        if (response.status !== 200) throw new Error('Key service unavailable');
        return response;
      } catch { throw new IdentityError('IDENTITY_UNAVAILABLE'); }
    },
  });
  return async function verifyFirebaseIdentity(token) {
    try {
      if (typeof token !== 'string' || token.length > 16384 || token.split('.').length !== 3) invalid();
      const header = decodeProtectedHeader(token);
      if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid || header.kid.length > 256 ||
          header.jku !== undefined || header.jwk !== undefined || header.x5u !== undefined) invalid();
      const currentDate = now();
      const {payload} = await jwtVerify(token, keys, {
        issuer, audience: projectId, algorithms: ['RS256'], currentDate,
        requiredClaims: ['iss', 'aud', 'sub', 'iat', 'exp', 'auth_time'],
      });
      const seconds = Math.floor(currentDate.getTime() / 1000);
      if (payload.aud !== projectId || typeof payload.sub !== 'string' || !payload.sub.trim() || payload.sub.length > 128 ||
          !Number.isSafeInteger(payload.iat) || payload.iat > seconds ||
          !Number.isSafeInteger(payload.exp) || payload.exp <= payload.iat ||
          !Number.isSafeInteger(payload.auth_time) || payload.auth_time < 0 || payload.auth_time > payload.iat ||
          (payload.user_id !== undefined && payload.user_id !== payload.sub)) invalid();
      // The signature and complete project binding are checked before this gate.
      if (payload.sub !== ownerUid) throw new IdentityError('ACCOUNT_NOT_ALLOWED');
      // A name is still a proposal. A Firebase login does not verify age.
      return Object.freeze({
        accountId: payload.sub,
        proposedName: typeof payload.name === 'string' ? payload.name.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 160) || null : null,
        assurance: 'unverified', authTime: payload.auth_time, expiresAt: payload.exp,
      });
    } catch (error) {
      if (error instanceof IdentityError) throw error;
      // Never echo an ID token, claim, key response, or library diagnostic.
      throw new IdentityError('IDENTITY_INVALID');
    }
  };
}
