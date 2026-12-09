import test,{before,after,beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {createServer} from 'node:net';
import EmbeddedPostgres from 'embedded-postgres';
import postgres from 'postgres';
import {generateKeyPair,exportJWK,SignJWT} from 'jose';
import {createFirebaseVerifier} from '../supabase/functions/atlas-account/firebase-identity.js';
import {createAccountHandler} from '../supabase/functions/atlas-account/handler.js';
import {AccountStore} from '../supabase/functions/atlas-account/store.js';
import {ACCOUNT_OWNER,ACCOUNT_ORIGIN,digest} from '../supabase/functions/atlas-account/protocol.js';
import {makeProfile} from '../src/profiles.js';
import {AccountSession,ACCOUNT_SESSION_KEY} from '../src/account-session.js';
import {AccountProfiles} from '../src/account-profiles.js';
import {ArrivalRecords} from '../src/arrival-records.js';
import {starterDraft} from '../src/starter-data.js';

// Loopback database and locally signed fixture tokens only. The UID exercises
// the shipped one-account gate; no real Firebase identity is used or minted.
const migration=await readFile(new URL('../supabase/migrations/20261209175035_atlas_account_identity.sql',import.meta.url),'utf8');
const rollback=await readFile(new URL('../supabase/migrations/rollback/20261209175035_atlas_account_identity.rollback.sql',import.meta.url),'utf8');
const projectId='atlas-account-fixture';
const keys=await generateKeyPair('RS256'),jwk={...await exportJWK(keys.publicKey),kid:'account-fixture-key',alg:'RS256',use:'sig'};
let pg,sql,store,handler,folder;
const signed=(uid=ACCOUNT_OWNER,extra={})=>{const now=Math.floor(Date.now()/1000);return new SignJWT({
  iss:'https://securetoken.google.com/'+projectId,aud:projectId,sub:uid,user_id:uid,
  iat:now,exp:now+300,auth_time:now-60,name:'Example Holder',...extra
}).setProtectedHeader({alg:'RS256',kid:jwk.kid}).sign(keys.privateKey);};
const req=(path,method='GET',credential=null,data,origin=ACCOUNT_ORIGIN)=>new Request('https://fixture.invalid/functions/v1/atlas-account'+path,{
  method,headers:{Origin:origin,'Content-Type':'application/json',...(credential?{Authorization:'Bearer '+credential}:{})},
  ...(data===undefined?{}:{body:JSON.stringify(data)})
});
async function call(path,method,credential,data){const response=await handler(req(path,method,credential,data));return {status:response.status,body:await response.json()};}
async function login(){const result=await call('/sign-in','POST',await signed(),{});assert.equal(result.status,200);return result.body;}
const recordSet=()=>({'living-atlas.profiles.v4':JSON.stringify({version:1,completed:true,activeId:ACCOUNT_OWNER,regularId:ACCOUNT_OWNER,
  profiles:[makeProfile('Example Holder',{id:ACCOUNT_OWNER,age:34})],entries:[]}),
  'living-atlas.access.v4':JSON.stringify({version:1,places:{[ACCOUNT_OWNER]:{pins:['boycott'],recent:['square']}},staffState:{helpers:[],proposals:[{id:'synthetic-kept-answer',status:'accepted'}]}})});

before(async()=>{
  folder=await mkdtemp('/tmp/atlas-account-pg-');
  const socket=createServer();await new Promise(r=>socket.listen(0,'127.0.0.1',r));const port=socket.address().port;await new Promise(r=>socket.close(r));
  pg=new EmbeddedPostgres({databaseDir:folder+'/db',user:'account_test',password:'local-only-fixture',port,persistent:false,postgresFlags:['-h','127.0.0.1'],onLog:()=>{},onError:()=>{}});
  await pg.initialise();await pg.start();
  sql=postgres({host:'127.0.0.1',port,user:'account_test',password:'local-only-fixture',database:'postgres',max:5,prepare:false,onnotice:()=>{}});
  await sql`CREATE ROLE anon`;await sql`CREATE ROLE authenticated`;store=new AccountStore(sql);
  const verifyIdentity=createFirebaseVerifier({projectId,ownerUid:ACCOUNT_OWNER,fetchImpl:async()=>Response.json({keys:[jwk]})});
  handler=createAccountHandler({store,verifyIdentity});
});
beforeEach(async()=>{await sql.unsafe('DROP SCHEMA IF EXISTS atlas_account CASCADE');await sql.unsafe(migration);});
after(async()=>{await sql?.end();await pg?.stop();if(folder)await rm(folder,{recursive:true,force:true});});

test('migration has one allowlisted uid, private RLS tables, and a rollback that preserves used records',async()=>{
  assert.deepEqual(Array.from(await sql`SELECT * FROM atlas_account.allowlist`),[{account_id:ACCOUNT_OWNER,enabled:true}]);
  const tables=await sql`SELECT relrowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='atlas_account' AND relkind='r'`;
  assert.equal(tables.length,5);assert(tables.every(t=>t.relrowsecurity));
  for(const role of ['anon','authenticated'])await assert.rejects(sql.begin(async tx=>{await tx.unsafe('SET LOCAL ROLE '+role);await tx`SELECT * FROM atlas_account.worlds`;}),e=>e.code==='42501');
  await sql.unsafe(rollback);await sql.unsafe(migration);await login();
  const connection=await sql.reserve();try{await assert.rejects(connection.unsafe(rollback),/Account records exist/);await connection.unsafe('ROLLBACK');}finally{connection.release();}
  assert.equal((await sql`SELECT * FROM atlas_account.links`).length,1);
});
test('server verified identity creates an empty Unverified account; two sessions read the same saved world',async()=>{
  const one=await login(),two=await login();assert.notEqual(one.session,two.session);
  assert.equal(one.account.id,ACCOUNT_OWNER);assert.equal(one.account.assurance,'unverified');assert.equal(one.account.confirmedName,null);
  const initial=await call('/world','GET',one.session);assert.deepEqual(initial.body.records,{});assert.equal(initial.body.revision,0);
  assert.equal((await call('/world','PUT',one.session,{revision:0,requestId:crypto.randomUUID(),records:recordSet()})).body.code,'NAME_REQUIRED');
  const confirmed=await call('/name','POST',one.session,{name:'Example Holder'});assert.equal(confirmed.body.receipt.action,'name_confirmed');
  const save=await call('/world','PUT',one.session,{revision:0,requestId:crypto.randomUUID(),records:recordSet()});assert.equal(save.status,200);
  const other=await call('/world','GET',two.session);assert.equal(other.body.revision,1);assert.deepEqual(other.body.records,recordSet());
  const stored=await sql`SELECT token_sha256 FROM atlas_account.sessions`;
  const expectedHash=await digest(one.session);
  assert(stored.some(r=>r.token_sha256===expectedHash));
  assert(!JSON.stringify(stored).includes(one.session));
});
test('a valid other Firebase identity, anonymous holder and client-claimed uid cannot become the account',async()=>{
  const other=await call('/sign-in','POST',await signed('synthetic-other'),{});
  assert.equal(other.status,403);assert.equal(other.body.message,"Atlas sign-in is open to the owner's account while we prove it");
  assert.equal((await sql`SELECT * FROM atlas_account.links`).length,0);
  const claimed=await call('/sign-in','POST',await signed(),{accountId:ACCOUNT_OWNER});assert.equal(claimed.status,400);
  const anonymous='a'.repeat(64);
  assert.equal((await call('/sign-in','POST',anonymous,{})).status,401);
  assert.equal((await call('/world','GET',anonymous)).status,401);
  assert.equal((await sql`SELECT * FROM atlas_account.links`).length,0);
});
test('revision conflicts never overwrite another device; a retried save is idempotent',async()=>{
  const a=await login(),b=await login();await call('/name','POST',a.session,{name:'Example Holder'});
  const data={revision:0,requestId:crypto.randomUUID(),records:recordSet()};
  const first=await call('/world','PUT',a.session,data),retry=await call('/world','PUT',a.session,data);
  assert.equal(first.status,200);assert.equal(retry.body.receiptId,first.body.receiptId);
  assert.equal((await call('/world','PUT',b.session,{...data,requestId:crypto.randomUUID(),records:{}})).status,409);
  assert.deepEqual((await call('/world','GET',b.session)).body.records,data.records);
  assert.equal((await sql`SELECT * FROM atlas_account.receipts WHERE action='world_saved'`).length,1);
});
test('revoking the link closes every session, preserves the world and forbids reusing a pre-revocation token',async()=>{
  const oldIdentity=await signed(),a=await login(),b=await login();await call('/name','POST',a.session,{name:'Example Holder'});
  await call('/world','PUT',a.session,{revision:0,requestId:crypto.randomUUID(),records:recordSet()});
  const revoked=await call('/revoke','POST',a.session,{});assert.equal(revoked.status,200);assert.equal(revoked.body.receipt.action,'account_link_revoked');
  for(const credential of [a.session,b.session]){
    for(const path of ['/world','/receipts'])assert.equal((await call(path,'GET',credential)).status,401);
    assert.equal((await call('/world','PUT',credential,{revision:1,requestId:crypto.randomUUID(),records:{}})).status,401);
  }
  assert.equal((await call('/sign-in','POST',oldIdentity,{})).body.code,'REAUTH_REQUIRED');
  const [world]=await sql`SELECT * FROM atlas_account.worlds`;assert.equal(Number(world.revision),1);assert.deepEqual(world.records,recordSet());
  // Advance the recorded revocation boundary in this loopback fixture only;
  // the freshly signed auth_time now follows it, without waiting on wall time.
  await sql`UPDATE atlas_account.links SET reauth_after=clock_timestamp()-interval '2 seconds'`;
  const fresh=await call('/sign-in','POST',await signed(ACCOUNT_OWNER,{auth_time:Math.floor(Date.now()/1000)}),{});
  assert.equal(fresh.status,200);assert.deepEqual((await call('/world','GET',fresh.body.session)).body.records,recordSet());
  assert.equal((await call('/sign-in','POST',oldIdentity,{})).body.code,'REAUTH_REQUIRED','reconnection does not revive older Firebase tokens');
});
test('sign-out closes only its session; expiry and disabling the allowlist are checked on every use',async()=>{
  const a=await login(),b=await login();assert.equal((await call('/sign-out','POST',a.session,{})).status,200);
  assert.equal((await call('/world','GET',a.session)).status,401);assert.equal((await call('/world','GET',b.session)).status,200);
  await sql`UPDATE atlas_account.sessions SET issued_at=clock_timestamp()-interval '2 hours',expires_at=clock_timestamp()-interval '1 hour' WHERE token_sha256=${await digest(b.session)}`;
  assert.equal((await call('/world','GET',b.session)).status,401);
  const c=await login();await sql`UPDATE atlas_account.allowlist SET enabled=false`;
  assert.equal((await call('/world','GET',c.session)).status,401);assert.equal((await call('/sign-in','POST',await signed(),{})).status,403);
});
test('server account identity cannot be upgraded from saved profile data or source credentials',async()=>{
  const a=await login();await call('/name','POST',a.session,{name:'Example Holder'});
  for(const change of [p=>p.id='another-account',p=>p.identity.backing='verified',p=>p.isTest=true,p=>p.playAs='owner',p=>p.groups=['family']]){
    const records=recordSet(),profile=JSON.parse(records['living-atlas.profiles.v4']);change(profile.profiles[0]);records['living-atlas.profiles.v4']=JSON.stringify(profile);
    assert.equal((await call('/world','PUT',a.session,{revision:0,requestId:crypto.randomUUID(),records})).status,400);
  }
  assert.equal((await call('/world','PUT',a.session,{revision:0,requestId:crypto.randomUUID(),records:{'atlas-ai-anonymous-holder':'a'.repeat(64)}})).status,400);
  const hostile=await handler(req('/world','GET',a.session,undefined,'https://unrelated.invalid'));assert.equal(hostile.status,403);assert.equal(hostile.headers.get('Access-Control-Allow-Origin'),null);
  assert.equal((await call('/world?accountId=another','GET',a.session)).status,400);
});

const memory=()=>{const data=new Map();return {getItem:key=>data.get(key)??null,setItem:(key,value)=>data.set(key,value),removeItem:key=>data.delete(key)};};
function browser({fetchImpl,onClosed,onRemoteChange}={}){
  const storage=memory(),calls=[];
  const session=new AccountSession({sessionStorage:()=>storage,debounceMs:60000,onClosed,onRemoteChange,fetchImpl:fetchImpl??(async(url,options)=>{
    calls.push({path:new URL(url).pathname,body:options.body});
    return handler(new Request(url,{...options,headers:{...options.headers,Origin:ACCOUNT_ORIGIN}}));
  })});
  return {session,storage,calls};
}
test('fresh browser account has no TEST MODE fixtures; a real starter, Lens and grant arrive in a second session',async()=>{
  const a=browser(),b=browser();
  try{
    await a.session.signIn(await signed());const profiles=new AccountProfiles(a.session);await profiles.ready;
    assert.equal(profiles.profiles.length,0);assert.equal(profiles.completed,false);
    const proposed=profiles.proposedProfile();assert.equal(proposed.id,ACCOUNT_OWNER);assert.equal(proposed.name,'Example Holder');
    assert.equal(proposed.identity.display,'real');assert.equal(proposed.identity.backing,'none');assert.equal(proposed.age,0);assert.equal(proposed.preset,null);
    const records=new ArrivalRecords(()=>a.session.storage);await records.ready;profiles.arrivalRecords=records;
    proposed.age=34;const interview=await records.saveInterview({hobbies:'birds and bread',sources:[]},ACCOUNT_OWNER);
    const draft=starterDraft({profile:proposed,interview,start:'scratch',proposals:[],references:[]});await records.claimStarter(draft,ACCOUNT_OWNER);
    await profiles.setup({...proposed,homePlaceId:draft.projection.rootPlaceId,arrivalId:interview.id});
    assert.equal(profiles.current().signedIn,true);assert.equal(profiles.current().testMode,false);
    assert.equal(profiles.active().identity.backing,'none');
    assert.throws(()=>profiles.setOverride({identity:{backing:'verified'}}),/signed-out TEST MODE/);
    assert.throws(()=>profiles.saveAs('Another'),/one profile/);
    assert.throws(()=>profiles.switchProfile('seed-me'),/signed-in account/);
    await b.session.signIn(await signed());const other=new AccountProfiles(b.session);await other.ready;
    assert.equal(other.active().homePlaceId,'home/'+ACCOUNT_OWNER);assert.equal(other.profiles.length,1);
    assert.deepEqual(other.active().limits,profiles.active().limits);
    assert.equal(new ArrivalRecords(()=>b.session.storage).starter(ACCOUNT_OWNER).projection.rootPlaceId,'home/'+ACCOUNT_OWNER);
    assert.equal(other.atlasRecords.state(other.current()).grants.length,1);
    const audit=await a.session.receipts();assert(audit.receipts.some(r=>r.action==='account_linked'));assert(audit.receipts.some(r=>r.action==='name_confirmed'));
    assert(a.storage.getItem(ACCOUNT_SESSION_KEY));assert.equal(a.storage.getItem('living-atlas.profiles.v4'),null);
    assert(!Object.keys(a.session).some(k=>/token|credential/i.test(k)),'bearer is not an enumerable diagnostic property');
  }finally{a.session.dispose();b.session.dispose();}
});
test('a lost save response retries the same receipt and retains edits made while it was saving',async()=>{
  let lose=true,release,started;
  const waiting=new Promise(r=>started=r);
  const a=browser({fetchImpl:async(url,options)=>{
    const response=await handler(new Request(url,{...options,headers:{...options.headers,Origin:ACCOUNT_ORIGIN}}));
    if(options.method==='PUT'&&lose){lose=false;started();await new Promise(r=>release=r);throw new Error('synthetic network loss after commit');}
    return response;
  }});
  try{
    await a.session.signIn(await signed());a.session.storage.setItem('living-atlas.builder.v1','{"version":1,"drafts":[]}');
    const saving=a.session.flush();await waiting;
    a.session.storage.setItem('living-atlas.builder.v1','{"version":1,"drafts":[{"id":"new-edit"}]}');release();
    await assert.rejects(saving,/Unsaved changes/);assert.equal(a.session.state,'error');
    await a.session.flush();assert.equal(a.session.state,'saved');assert.equal(a.session.revision,2);
    assert.equal((await sql`SELECT * FROM atlas_account.receipts WHERE action='world_saved'`).length,2,'first snapshot is not duplicated after the lost response');
    const [world]=await sql`SELECT records FROM atlas_account.worlds`;assert.equal(world.records['living-atlas.builder.v1'],a.session.records['living-atlas.builder.v1']);
  }finally{a.session.dispose();}
});
test('browser conflict keeps unsaved records; revocation clears the account credential and never writes local TEST MODE',async()=>{
  let closed=0,remote=0;const a=browser(),b=browser({onClosed:()=>closed++,onRemoteChange:()=>remote++});
  const local=memory();local.setItem('living-atlas.profiles.v4','existing local world');local.setItem('atlas-ai-anonymous-holder','c'.repeat(64));
  try{
    await a.session.signIn(await signed());await b.session.signIn(await signed());
    a.session.storage.setItem('living-atlas.builder.v1','{"version":1}');await a.session.flush();
    b.session.storage.setItem('living-atlas.builder.v1','{"version":1,"note":"unsaved"}');await assert.rejects(b.session.flush(),/another session/);
    assert.equal(b.session.state,'conflict');assert.match(b.session.storage.getItem('living-atlas.builder.v1'),/unsaved/);
    assert.throws(()=>b.session.storage.setItem('living-atlas.builder.v1','{}'),/another session/);
    assert.throws(()=>b.session.storage.setItem('atlas-ai-anonymous-holder','c'.repeat(64)),/could not be saved/);
    const revoked=await a.session.revoke();assert.equal(revoked.receipt.action,'account_link_revoked');
    assert.equal(a.storage.getItem(ACCOUNT_SESSION_KEY),null);await assert.rejects(b.session.check(),/session has closed/);
    assert.equal(b.storage.getItem(ACCOUNT_SESSION_KEY),null);assert.equal(closed,1);assert.equal(remote,0);
    assert.throws(()=>b.session.storage.setItem('living-atlas.builder.v1','{}'),/session has closed/);
    assert.equal(local.getItem('living-atlas.profiles.v4'),'existing local world');assert.equal(local.getItem('atlas-ai-anonymous-holder'),'c'.repeat(64));
  }finally{a.session.dispose();b.session.dispose();}
});
