// UI fixtures only: every identity/account response is intercepted locally.
// This is not evidence of a real Google identity or live-owner acceptance.
const {chromium}=require(process.env.ATLAS_PLAYWRIGHT_MODULE||'playwright-core');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const completeArrival=require('./arrival-setup.cjs');
const base=process.env.ATLAS_URL||'http://127.0.0.1:8011/';
const api='https://ftnxmuenqfqkodizyekk.supabase.co/functions/v1/atlas-account';
const accountRequests=[];
const uid='Q5yb8QxUFsXd8IpTtnBGtdof4L63',sessions=new Set(),receipts=[],requests=[],errors=[];
let name=null,serial=0,revoked=false,passed=0,worldRecords={},revision=0,accountHome;
const account=()=>({id:uid,assurance:'unverified',startingPresentation:'real',confirmedName:name});
const receipt=(action,summary={})=>{const r={id:'synthetic-account-record-'+(receipts.length+1),action,time:new Date().toISOString(),summary};receipts.push(r);return r;};
const fixtureSDK=`export const initializeApp=()=>({}),inMemoryPersistence={type:'NONE'},browserPopupRedirectResolver={};
export const initializeAuth=(app,options)=>{window.fixturePersistence=options.persistence.type;return {};};
export class GoogleAuthProvider{setCustomParameters(p){window.fixtureProvider=p;}}
export async function signInWithPopup(){if(window.fixtureCancel)throw {code:'auth/popup-closed-by-user'};return {user:{getIdToken:async()=>window.fixtureOther?'fixture-valid-other':'fixture-valid-owner'}};}
export async function signOut(){window.fixtureFirebaseCleared=true;}`;
(async()=>{
 const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox','--enable-unsafe-swiftshader']});
 const pages=[];
 const make=async()=>{
  const context=await browser.newContext({viewport:{width:430,height:932},hasTouch:true,isMobile:true});const p=await context.newPage();p.setDefaultTimeout(12000);p.setDefaultNavigationTimeout(15000);pages.push(p);p.on('pageerror',e=>errors.push(e.message));p.on('request',r=>requests.push(r.url()));
  await p.route('https://ftnxmuenqfqkodizyekk.supabase.co/**',r=>r.abort());
  await p.route('**/vendor/firebase/auth.js*',r=>r.fulfill({contentType:'text/javascript',body:fixtureSDK}));
  await p.route(api+'/**',async route=>{
   const r=route.request(),path=new URL(r.url()).pathname.split('/atlas-account')[1],credential=r.headers().authorization?.replace('Bearer ',''),data=r.postDataJSON();
   accountRequests.push({path,method:r.method()});
   let status=200,body;
   if(r.method()==='OPTIONS'){await route.fulfill({status:204,headers:{'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'Authorization,Content-Type','Access-Control-Allow-Methods':'GET,POST,PUT,OPTIONS'}});return;}
   if(path==='/sign-in'){
    if(credential!=='fixture-valid-owner'){status=403;body={code:'ACCOUNT_NOT_ALLOWED'};}
    else{const session=(++serial).toString(16).padStart(64,'0');sessions.add(session);revoked=false;body={session,account:account(),proposedName:'Example Holder',receipt:receipt('session_issued',{expiresAt:'2026-12-10T12:00:00Z'})};}
   }else if(!sessions.has(credential)||revoked){status=401;body={code:'SESSION_CLOSED'};}
   else if(path==='/world'&&r.method()==='PUT'){worldRecords=data.records;body={revision:++revision,savedAt:new Date().toISOString(),receiptId:'fixture-world-write'};}
   else if(path==='/world')body={account:account(),revision,records:worldRecords,expiresAt:'2026-12-10T12:00:00Z'};
   else if(path==='/name'){name=data.name;body={account:account(),receipt:receipt('name_confirmed',{name})};}
   else if(path==='/receipts')body={account:account(),receipts:[...receipts].reverse()};
   else if(path==='/revoke'){revoked=true;sessions.clear();body={receipt:receipt('account_link_revoked')};}
   else if(path==='/sign-out'){sessions.delete(credential);body={receipt:receipt('session_closed')};}
   else throw new Error('Unexpected fixture endpoint '+path);
   await route.fulfill({status,headers:{'Access-Control-Allow-Origin':'*'},contentType:'application/json',body:JSON.stringify(body)});
  });
  return p;
 };
 const check=async(label,fn)=>{if(process.env.ATLAS_ACCOUNT_CHECK&&!label.includes(process.env.ATLAS_ACCOUNT_CHECK))return;console.log('RUN '+label);try{await fn();}catch(error){for(const p of pages)console.error(await p.locator('body').innerText().catch(()=>''));throw error;}passed++;console.log('PASS '+label);};
 try{
  const a=await make();await a.addInitScript(()=>{if(!localStorage.getItem('local-world-sentinel'))localStorage.setItem('local-world-sentinel','existing private local world');});
  await check('explicit sign-in cancellation and another account speak without starting a world',async()=>{
   await a.goto(base+'?account&test&safe&ai=local');await a.locator('[data-account-action=signin]:enabled').waitFor();
   await a.evaluate(()=>window.fixtureCancel=true);await a.locator('[data-account-action=signin]').click();await a.getByText('Sign-in was cancelled. Nothing was linked.').waitFor();
   await a.evaluate(()=>{window.fixtureCancel=false;window.fixtureOther=true;});await a.locator('[data-account-action=signin]').click();await a.locator('#account-message').filter({hasText:"owner's account"}).waitFor();
   assert.equal(sessions.size,0);assert(!requests.some(u=>/\/src\/(?:runtime|source-catalog|build-ui)\.js/.test(u)));
  });
  await check('fresh verified sign-in confirms Named, enters its account home Unverified and leaves local records alone',async()=>{
   await a.evaluate(()=>window.fixtureOther=false);await a.locator('[data-account-action=signin]').click();await a.locator('#account-name-form').waitFor();
   assert.equal(name,null);assert.equal(await a.locator('[name=name]').inputValue(),'Example Holder');assert.match(await a.locator('#atlas-account').innerText(),/Signed in · Unverified/);
   assert.match(await a.locator('[data-account-world-state]').innerText(),/belong to this account/);await a.locator('#account-name-form button').click();await a.getByText('Your starting name is confirmed and recorded.').waitFor();
   await a.locator('[data-account-action=entrance]').click();await a.locator('#setup-form [name=age]').fill('34');await completeArrival(a,{square:false});
   await a.evaluate(()=>__atlas.discovery.profiles.session.flush());accountHome=await a.evaluate(()=>__atlas.state().context.room);
   assert.equal(await a.evaluate(()=>__atlas.state().lens.accountId),uid);assert.equal(await a.evaluate(()=>__atlas.state().activeProfile),uid);assert.equal(await a.evaluate(()=>__atlas.state().lens.identity.backing),'none');
   assert.equal(await a.evaluate(()=>localStorage.getItem('local-world-sentinel')),'existing private local world');assert.equal(await a.evaluate(()=>localStorage.getItem('living-atlas.profiles.v4')),null);
   assert.equal(await a.evaluate(async()=>(await import('./src/source-context.js')).sourceContext().accountId),uid);
   const stored=await a.evaluate(()=>({local:{...localStorage},session:{...sessionStorage}}));assert(!JSON.stringify(stored).includes('fixture-valid'));
   await fs.mkdir('work/account',{recursive:true});await a.screenshot({path:'work/account/linked-account-home.png'});
  });
  const b=await make();
  await check('another browser and a bare reload restore the same account home and confirmed name',async()=>{
   await b.goto(base+'?account&test&safe&ai=local');await b.locator('[data-account-action=signin]:enabled').click();await b.getByText('Starting name confirmed:').waitFor();await b.locator('[data-account-action=entrance]').click();
   await b.waitForFunction(home=>window.__atlas?.state().lens.signedIn&&atlasStatus().room===home,accountHome);assert.equal(await b.evaluate(()=>__atlas.state().lens.profileName),'Example Holder');
   await b.reload();await b.waitForFunction(home=>window.__atlas?.state().lens.signedIn&&atlasStatus().room===home,accountHome);
   await b.goto(base+'?account&page&test&ai=local');await b.locator('[data-account-action=entrance]').waitFor();await b.keyboard.press('Escape');await b.waitForFunction(()=>!!window.__atlasPage&&!document.querySelector('#atlas-account')?.open);assert.equal(await b.locator('#page-form').isVisible(),true);
   assert.equal(await b.evaluate(()=>__atlasPage.profiles.activeId),uid);
  });
  await check('positive fixture revocation closes both worlds and source contexts',async()=>{
   await a.evaluate(async()=>{const {openAccount}=await import('./src/account-entry.js');openAccount();});await a.locator('#account-revoke summary').click();await a.locator('[data-account-action=revoke]').click();await a.getByText('Your Atlas link is revoked. Its saved world is retained.').waitFor();
   await b.bringToFront();await b.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));await b.locator('#account-message').filter({hasText:'session has closed'}).waitFor();assert.equal(sessions.size,0);
   for(const p of [a,b]){assert.equal(await p.evaluate(()=>sessionStorage.getItem('living-atlas.account-session.v1')),null);assert.equal(await p.evaluate(async()=>(await import('./src/source-context.js')).sourceContext().mode),'closed');}
   assert(!requests.some(u=>u.includes('/functions/v1/atlas-sources')));await a.getByText('Last account record',{exact:true}).click();await a.getByText('All Atlas sessions closed. The saved account world is retained.').waitFor();
  });
  await check('a pre-existing local world survives sign-in and returns only after explicit signed-out entry',async()=>{
   for(const previous of pages)if(!previous.isClosed())await previous.context().close();
   const p=await make();await p.goto(base+'?test&safe&ai=local');await p.locator('#setup-form [name=age]').fill('34');await completeArrival(p,{square:false});
   const local=await p.evaluate(()=>({id:__atlas.state().activeProfile,home:atlasStatus().room,stored:localStorage.getItem('living-atlas.profiles.v4')}));assert.notEqual(local.id,uid);
   await p.locator('#profile-chip').click();await p.locator('[data-open-account]').click();await p.locator('[data-account-action=signin]:enabled').click();
   await p.waitForFunction(home=>window.__atlas?.state().lens.signedIn&&atlasStatus().room===home,accountHome);
   assert.equal(await p.evaluate(()=>localStorage.getItem('living-atlas.profiles.v4')),local.stored);
   await p.evaluate(async()=>{const {openAccount}=await import('./src/account-entry.js');openAccount();});await p.locator('[data-account-action=signout]').click();await p.locator('[data-account-action=local]').click();
   await p.waitForFunction(home=>window.__atlas&&!__atlas.state().lens.signedIn&&atlasStatus().room===home,local.home);assert.equal(await p.evaluate(()=>__atlas.state().activeProfile),local.id);
   assert.equal(await p.evaluate(async()=>(await import('./src/source-context.js')).sourceContext().mode),'local');
  });
  await check('failed saved-session verification stays closed until retry or explicit local entry',async()=>{
   const p=await make();const before=requests.length;await p.addInitScript(()=>sessionStorage.setItem('living-atlas.account-session.v1','e'.repeat(64)));
   await p.route(api+'/world',r=>r.abort());await p.goto(base+'?account');await p.locator('[data-account-action=retry]').waitFor();assert(!requests.slice(before).some(u=>/\/src\/(?:runtime|source-catalog|build-ui)\.js/.test(u)));
   await p.unroute(api+'/world');await p.locator('[data-account-action=retry]').click();await p.locator('#account-message').filter({hasText:'session has closed'}).waitFor();
  });
  await check('a fresh signed-out account page still has an entrance into local arrival',async()=>{
   const p=await make();await p.goto(base+'?account&test&safe&ai=local');await p.locator('[data-account-action=entrance]').click();await p.locator('#setup-form').waitFor();assert.equal(await p.locator('#world').isVisible(),true);
  });
  assert.deepEqual(errors,[]);console.log(JSON.stringify({passed,errors,liveIdentityCalls:0,liveAccountCalls:0,accountWorldEntry:'open with account source context; local world remains separate',accountWorldWrites:accountRequests.filter(r=>r.path==='/world'&&r.method==='PUT').length,realOwnerAcceptance:'not performed'}));
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
