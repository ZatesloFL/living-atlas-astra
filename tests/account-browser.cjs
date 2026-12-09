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
let name=null,serial=0,revoked=false,passed=0;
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
   else if(path==='/world')body={account:account(),revision:0,records:{},expiresAt:'2026-12-10T12:00:00Z'};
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
  await check('explicit sign-in opens before world imports; popup cancellation and a different account speak',async()=>{
   await a.goto(base+'?account');await a.locator('[data-account-action=signin]:enabled').waitFor();
   await a.evaluate(()=>window.fixtureCancel=true);await a.locator('[data-account-action=signin]').click();await a.getByText('Sign-in was cancelled. Nothing was linked.').waitFor();
   await a.evaluate(()=>{window.fixtureCancel=false;window.fixtureOther=true;});await a.locator('[data-account-action=signin]').click();await a.locator('#account-message').filter({hasText:"owner's account"}).waitFor();
   assert.equal(sessions.size,0);assert(!requests.some(u=>/\/src\/(?:runtime|source-catalog|build-ui)\.js/.test(u)));
  });
  await check('fresh verified session proposes a Named name and stays Unverified; no local world is claimed',async()=>{
   await a.evaluate(()=>window.fixtureOther=false);await a.locator('[data-account-action=signin]').click();await a.locator('#account-name-form').waitFor();
   assert.equal(name,null);assert.equal(await a.locator('[name=name]').inputValue(),'Example Holder');assert.match(await a.locator('#atlas-account').innerText(),/Signed in · Unverified/);
   assert.match(await a.locator('[data-account-world-state]').innerText(),/waiting for the source isolation update/);
   assert.equal(await a.evaluate(()=>localStorage.getItem('local-world-sentinel')),'existing private local world');
   assert.equal(await a.evaluate(()=>fixturePersistence),'NONE');assert(await a.evaluate(()=>fixtureFirebaseCleared));
   const stored=await a.evaluate(()=>({local:{...localStorage},session:{...sessionStorage}}));assert(!JSON.stringify(stored).includes('fixture-valid'));assert.equal(Object.keys(stored.local).length,1);
   await a.reload();await a.locator('#account-name-form').waitFor();assert.equal(await a.locator('[name=name]').inputValue(),'Example Holder');
   await a.locator('#account-name-form button').click();await a.getByText('Your starting name is confirmed and recorded.').waitFor();assert.equal(name,'Example Holder');
   await fs.mkdir('work/account',{recursive:true});await a.screenshot({path:'work/account/linked-phone-class.png'});
  });
  const b=await make();
  await check('independent browser restores the same confirmed account name and session survives reload',async()=>{
   await b.goto(base+'?account');await b.locator('[data-account-action=signin]:enabled').click();await b.getByText('Starting name confirmed:').waitFor();assert.equal(await b.locator('#account-name-form').count(),0);assert.equal(sessions.size,2);
   await b.reload();await b.getByText('Starting name confirmed:').waitFor();await b.locator('#account-records summary').click();await b.locator('[data-account-action=receipts]').click();await b.getByText('Starting name confirmed',{exact:true}).waitFor();
   assert(!await b.locator('[data-account-receipts]').innerText().then(t=>t.includes('{')));
  });
  await check('positive fixture revocation closes both browsers and retains a readable record',async()=>{
   await a.locator('#account-revoke summary').click();await a.locator('[data-account-action=revoke]').click();await a.getByText('Your Atlas link is revoked. Its saved world is retained.').waitFor();
   await b.bringToFront();await b.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));await b.locator('#account-message').filter({hasText:'session has closed'}).waitFor();assert.equal(sessions.size,0);
   assert.equal(await a.evaluate(()=>sessionStorage.getItem('living-atlas.account-session.v1')),null);assert.equal(await b.evaluate(()=>sessionStorage.getItem('living-atlas.account-session.v1')),null);
   await a.getByText('Last account record',{exact:true}).click();await a.getByText('All Atlas sessions closed. The saved account world is retained.').waitFor();
   assert(!requests.some(u=>u.includes('/functions/v1/atlas-sources')));assert(!requests.some(u=>/\/src\/(?:runtime|source-catalog|build-ui)\.js/.test(u)));
  });
  await check('signed-out Page arrival and profile both open the same sign-in surface; local starter still completes',async()=>{
   const p=await make();await p.goto(base+'?page&test&ai=local');await p.locator('#setup-form').waitFor();await p.locator('[data-open-account]').click();await p.locator('#account-title').filter({hasText:'Sign in with your Second Look account'}).waitFor();await p.locator('[data-account-action=close]').click();
   await p.locator('#setup-form [name=age]').fill('34');await completeArrival(p,{square:false});await p.waitForFunction(()=>window.__atlasPage?.profiles.completed);
   const profile=await p.evaluate(()=>__atlasPage.profiles.active());assert.equal(profile.identity.display,'real');assert.equal(profile.identity.backing,'none');assert.equal(profile.preset,null);assert(profile.homePlaceId);assert.notEqual(profile.id,uid);
   await p.evaluate(async()=>{const {openPresentation}=await import('./src/profile-presentation-ui.js');openPresentation(__atlasPage.atlasUI.ui,__atlasPage.profiles,()=>{});});await p.locator('[data-open-account]').click();await p.locator('#atlas-account[open]').waitFor();
   assert.equal(await p.evaluate(()=>sessionStorage.getItem('living-atlas.account-session.v1')),null);
  });
  await check('saved-session connection failure holds entry and never boots a local world',async()=>{
   const p=await make();const before=requests.length;
   await p.addInitScript(()=>sessionStorage.setItem('living-atlas.account-session.v1','e'.repeat(64)));
   await p.route(api+'/world',r=>r.abort());await p.goto(base+'?account');await p.getByText('Checking saved sign-in',{exact:true}).waitFor();await p.locator('[data-account-action=retry]').waitFor();
   assert.equal(await p.locator('[data-account-action=local]').count(),0);assert.equal(await p.locator('[data-account-action=signin]').count(),0);
   assert(!requests.slice(before).some(u=>/\/src\/(?:runtime|source-catalog|build-ui)\.js/.test(u)));
   await p.unroute(api+'/world');await p.locator('[data-account-action=retry]').click();await p.locator('#account-message').filter({hasText:'session has closed'}).waitFor();
  });
  await check('a failed sign-in download has an explicit working retry without starting authentication',async()=>{
   const p=await make();const failed=r=>r.fulfill({status:503,body:'fixture download failure'});await p.route('**/vendor/firebase/auth.js',failed);
   await p.goto(base+'?account');await p.locator('[data-account-action=prepare]').waitFor();assert.match(await p.locator('#account-message').innerText(),/could not load/);
   await p.unroute('**/vendor/firebase/auth.js',failed);await p.locator('[data-account-action=prepare]').click();await p.locator('[data-account-action=signin]:enabled').waitFor();assert.equal(await p.locator('#account-name-form').count(),0);
  });
  await check('signed-out 3D arrival still owns its local starter and profile offers the account door',async()=>{
   const p=await make();await p.goto(base+'?test&safe&ai=local');await p.locator('#setup-form [name=age]').fill('34');await completeArrival(p,{square:false});await p.waitForFunction(()=>window.__atlas?.state().activeProfile);
   assert.equal(await p.evaluate(()=>__atlas.state().lens.testMode),false);assert.match(await p.evaluate(()=>atlasStatus().room),/^home\//);
   await p.locator('#profile-chip').click();await p.locator('[data-open-account]').click();await p.locator('#atlas-account[open]').waitFor();assert.equal(await p.evaluate(()=>__atlas.state().profiles.session),undefined);
  });
  await check('post-sign-in Back keeps the local renderer alive; reload and a bare URL open the same local world',async()=>{
   for(const previous of pages)if(!previous.isClosed())await previous.context().close();
   const p=await make();name=null;
   await p.goto(base+'?test&safe&ai=local');await p.locator('#setup-form [name=age]').fill('34');await completeArrival(p,{square:false});
   const local=await p.evaluate(()=>({id:__atlas.state().activeProfile,home:__atlas.state().context.room,entrance:__atlas.state().viewpoint.entrance}));assert.notEqual(local.id,uid);
   await p.locator('#profile-chip').click();await p.locator('[data-open-account]').click();await p.locator('[data-account-action=signin]:enabled').click();await p.locator('#account-name-form button').click();await p.getByText('Your starting name is confirmed and recorded.').waitFor();
   await p.locator('[data-account-action=entrance]').click();await p.waitForFunction(()=>!document.querySelector('#atlas-account')?.open&&atlasDiagnostics().render?.firstFramePassed);
   assert.equal(await p.locator('#world').isVisible(),true);assert.equal(await p.evaluate(()=>document.body.classList.contains('account-locked')),false);
   assert.equal(await p.evaluate(()=>__atlas.state().activeProfile),local.id);assert.equal(await p.evaluate(()=>__atlas.state().context.room),local.home);
   assert(await p.evaluate(()=>sessionStorage.getItem('living-atlas.account-session.v1')));
   await p.screenshot({path:'work/account/entrance-after-signin.png'});
   console.log('CHECK arrival reload');await p.reload();await p.waitForFunction(()=>!!window.__atlas&&atlasDiagnostics().render?.firstFramePassed);assert.equal(await p.locator('#atlas-account[open]').count(),0);assert.equal(await p.evaluate(()=>__atlas.state().activeProfile),local.id);
   console.log('CHECK bare URL');await p.goto(base);await p.waitForFunction(()=>atlasDiagnostics().render?.firstFramePassed);assert.equal(await p.locator('#atlas-account[open]').count(),0);assert.equal(await p.locator('#world').isVisible(),true);
   assert.equal(await p.evaluate(()=>JSON.parse(localStorage.getItem('living-atlas.profiles.v4')).activeId),local.id);
   await p.evaluate(async()=>{const {openAccount}=await import('./src/account-entry.js');openAccount();});await p.locator('[data-account-action=entrance]').waitFor();await p.screenshot({path:'work/account/account-after-cold-load.png'});await p.locator('[data-account-action=entrance]').click();await p.waitForFunction(()=>!document.querySelector('#atlas-account')?.open);
   console.log('CHECK cold account');await p.goto(base+'?account&test&safe&ai=local');await p.getByText('Starting name confirmed:').waitFor();assert.equal(await p.evaluate(()=>!!window.__atlas),false);await p.locator('[data-account-action=entrance]').click();await p.waitForFunction(()=>!!window.__atlas&&atlasDiagnostics().render?.firstFramePassed);assert.equal(await p.locator('#world').isVisible(),true);assert.equal(await p.evaluate(()=>__atlas.state().activeProfile),local.id);
   console.log('CHECK Page escape');await p.goto(base+'?account&page&test&ai=local');await p.locator('[data-account-action=entrance]').waitFor();await p.keyboard.press('Escape');await p.waitForFunction(()=>!!window.__atlasPage&&!document.querySelector('#atlas-account')?.open);assert.equal(await p.locator('#page-form').isVisible(),true);assert.equal(await p.evaluate(()=>__atlasPage.profiles.activeId),local.id);
  });
  await check('a fresh local browser can leave the explicit account screen and reach local arrival without a link or blank screen',async()=>{
   const p=await make();await p.goto(base+'?account&test&safe&ai=local');await p.locator('[data-account-action=entrance]').click();await p.locator('#setup-form').waitFor();assert.equal(await p.locator('#world').isVisible(),true);assert.equal(await p.evaluate(()=>sessionStorage.getItem('living-atlas.account-session.v1')),null);
  });
  assert.equal(accountRequests.filter(r=>r.path==='/world'&&r.method==='PUT').length,0);
  assert.deepEqual(errors,[]);console.log(JSON.stringify({passed,errors,liveIdentityCalls:0,liveAccountCalls:0,accountWorldEntry:'held; local world remains independently navigable',accountWorldWrites:0,realOwnerAcceptance:'not performed'}));
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
