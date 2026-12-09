import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPair, exportJWK, SignJWT} from 'jose';
import {createFirebaseVerifier, GOOGLE_TOKEN_KEYS, OWNER_ONLY_MESSAGE, IdentityError} from '../supabase/functions/atlas-account/firebase-identity.js';
import {FIREBASE_PROJECT_ID} from '../supabase/functions/atlas-account/identity-config.js';
import {SECOND_LOOK_FIREBASE} from '../src/second-look-config.js';

// All identities, keys, names, and tokens in this suite are synthetic. No
// Firebase, Second Look, Supabase, or owner account is contacted or impersonated.
const projectId = 'atlas-identity-test', ownerUid = 'synthetic-owner';
test('deployment issuer matches the inspected Second Look public configuration',()=>{
  assert.equal(FIREBASE_PROJECT_ID,SECOND_LOOK_FIREBASE.projectId);
  assert.equal(SECOND_LOOK_FIREBASE.authDomain,FIREBASE_PROJECT_ID+'.firebaseapp.com');
});
const seconds = 1807372800, now = () => new Date(seconds * 1000);
const pair = await generateKeyPair('RS256'), otherPair = await generateKeyPair('RS256');
const jwk = {...await exportJWK(pair.publicKey), kid: 'test-key', alg: 'RS256', use: 'sig'};
function token(overrides = {}, key = pair.privateKey, header = {}) {
  return new SignJWT({iss: 'https://securetoken.google.com/' + projectId, aud: projectId,
    sub: ownerUid, user_id: ownerUid, iat: seconds - 10, exp: seconds + 3500,
    auth_time: seconds - 100, name: 'Example Holder', email: 'synthetic@example.invalid',
    ...overrides}).setProtectedHeader({alg: 'RS256', kid: 'test-key', ...header}).sign(key);
}
function fixture(options = {}) {
  const calls = [];
  const verify = createFirebaseVerifier({projectId, ownerUid, now, fetchImpl: async (url, init) => {
    calls.push({url, init}); return Response.json({keys: [jwk]});
  }, ...options});
  return {verify, calls};
}
const rejects = (promise, code = 'IDENTITY_INVALID') => assert.rejects(promise, e => e instanceof IdentityError && e.code === code);

test('verified owner identity stays Unverified; name is a proposal and token/email are not returned', async () => {
  const {verify, calls} = fixture();
  const result = await verify(await token());
  assert.deepEqual(result, {accountId: ownerUid, proposedName: 'Example Holder', assurance: 'unverified', authTime: seconds - 100, expiresAt: seconds + 3500});
  assert.equal(calls.length, 1); assert.equal(calls[0].url, GOOGLE_TOKEN_KEYS);
  assert.equal(calls[0].init.redirect, 'error'); assert.equal(calls[0].init.credentials, 'omit');
  await verify(await token()); assert.equal(calls.length, 1, 'public keys are cached');
});
test('a valid other account gets the exact owner-only refusal, even with the owner name or email', async () => {
  const {verify} = fixture();
  await assert.rejects(verify(await token({sub: 'synthetic-other', user_id: 'synthetic-other'})), e => e.code === 'ACCOUNT_NOT_ALLOWED' && e.message === OWNER_ONLY_MESSAGE);
});
test('configuration has no default project or owner account', () => {
  for (const options of [{}, {projectId}, {ownerUid}, {projectId: '*', ownerUid}, {projectId, ownerUid: '*'.repeat(129)}]) {
    assert.throws(() => createFirebaseVerifier(options), e => e.code === 'IDENTITY_NOT_CONFIGURED');
  }
});
test('unverified signatures, missing keys, unsigned tokens and oversized tokens are rejected', async () => {
  const {verify} = fixture();
  await rejects(verify(await token({}, otherPair.privateKey)));
  await rejects(verify(await token({}, pair.privateKey, {kid: 'unknown'})));
  await rejects(verify('eyJhbGciOiJub25lIn0.eyJzdWIiOiJzeW50aGV0aWMtb3duZXIifQ.'));
  await rejects(verify('x'.repeat(16385))); await rejects(verify(null));
  const signed = await token(); const parts = signed.split('.');
  parts[1] = Buffer.from(JSON.stringify({sub: ownerUid})).toString('base64url');
  await rejects(verify(parts.join('.')));
});
test('another Firebase project, an audience array, and mismatched uid cannot bind an account', async () => {
  const {verify} = fixture();
  for (const claims of [{iss: 'https://securetoken.google.com/another-project'}, {aud: 'another-project'},
    {aud: [projectId, 'another-project']}, {user_id: 'somebody-else'}, {sub: ''}, {sub: 'x'.repeat(129)}]) {
    await rejects(verify(await token(claims)));
  }
});
test('expired, future, missing and malformed time claims fail closed', async () => {
  const {verify} = fixture();
  for (const claims of [{exp: seconds}, {iat: seconds + 1}, {auth_time: seconds + 1},
    {auth_time: seconds - 5}, {auth_time: -1}, {auth_time: '1807372700'},
    {auth_time: undefined}, {iat: undefined}, {exp: undefined}, {exp: seconds + .5}]) {
    await rejects(verify(await token(claims)));
  }
});
test('token-supplied key locations are refused before fetching', async () => {
  const {verify, calls} = fixture();
  for (const header of [{jku: 'https://example.invalid/keys'}, {x5u: 'https://example.invalid/certificate'}, {jwk}]) {
    await rejects(verify(await token({}, pair.privateKey, header)));
  }
  assert.equal(calls.length, 0);
});
test('key-service failure or redirect never accepts identity and reveals no raw diagnostic', async () => {
  const signed = await token();
  for (const fetchImpl of [async () => {throw new Error('private transport detail');}, async () => new Response('', {status: 302, headers: {location: 'https://example.invalid'}})]) {
    const {verify} = fixture({fetchImpl});
    await rejects(verify(signed), 'IDENTITY_UNAVAILABLE');
  }
  const {verify} = fixture({fetchImpl: async () => new Response('not JSON')});
  await rejects(verify(signed));
});
test('a missing name is not silently replaced with email or a client-selected name', async () => {
  const {verify} = fixture();
  assert.equal((await verify(await token({name: undefined}))).proposedName, null);
  assert.equal((await verify(await token({name: ' \u0000Example Holder\n '}))).proposedName, 'Example Holder');
});
