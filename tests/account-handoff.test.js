import test from 'node:test';
import assert from 'node:assert/strict';
import {signInSecondLook} from '../src/second-look-signin.js';
import {accountReceiptText} from '../src/account-record-view.js';
import {AccountSession,ACCOUNT_SESSION_KEY} from '../src/account-session.js';

test('handoff submits only the Firebase token to the account verifier, then clears Firebase state',async()=>{
 const calls=[],auth={},provider={};
 const ready={auth,provider,sdk:{signInWithPopup:async(a,p)=>{assert.equal(a,auth);assert.equal(p,provider);return {user:{getIdToken:async()=> 'fixture-token'}};},signOut:async a=>calls.push(['cleared',a])}};
 const result=await signInSecondLook({signIn:async token=>{calls.push(['verify',token]);return {account:{assurance:'unverified'}};}},ready);
 assert.equal(result.account.assurance,'unverified');assert.deepEqual(calls,[['verify','fixture-token'],['cleared',auth]]);
 calls.length=0;await assert.rejects(signInSecondLook({signIn:async()=>{throw new Error('Owner-only decline');}},ready),/Owner-only decline/);
 assert.deepEqual(calls,[['cleared',auth]]);
});
test('cancelled popup is plain, never reaches the verifier and still clears Firebase state',async()=>{
 let cleared=false;
 await assert.rejects(signInSecondLook({signIn:()=>assert.fail('No account exchange')},{sdk:{signInWithPopup:async()=>{throw {code:'auth/popup-closed-by-user',message:'SDK details must not escape'};},signOut:async()=>{cleared=true;}}}),/cancelled.*Nothing was linked/);
 assert(cleared);
});
test('unreadable saved account credential closes explicitly instead of selecting local identity',async()=>{
 let closed=false;const data=new Map([[ACCOUNT_SESSION_KEY,'broken']]);
 const session=new AccountSession({sessionStorage:()=>({getItem:k=>data.get(k),removeItem:k=>data.delete(k)}),onClosed:()=>closed=true,fetchImpl:()=>assert.fail('Invalid credential is not sent')});
 await assert.rejects(session.resume(),e=>e.code==='SESSION_CLOSED');assert(closed);assert.equal(session.connected,false);assert.equal(data.size,0);
});
test('account receipt face summarizes real fields without JSON or a session identifier',()=>{
 const view=accountReceiptText({action:'session_issued',id:'record-id',time:'2026-12-09T20:00:00Z',summary:{sessionId:'private-record-id',expiresAt:'2026-12-10T08:00:00Z'}});
 assert.equal(view.title,'Signed in to Atlas');assert.match(view.detail,/expires/);assert(!JSON.stringify(view).includes('private-record-id'));
 const revoked=accountReceiptText({action:'account_link_revoked',time:'2026-12-09T20:00:00Z',summary:{}});assert.match(revoked.detail,/All Atlas sessions closed/);
});
