import {AccountSession} from './account-session.js';
import {prepareSecondLookSignIn,signInSecondLook} from './second-look-signin.js';
import {ACCOUNT_WORLD_READY,accountStores} from './account-world.js';
import {clearSourceContext,sourceContext} from './source-context.js';
import {accountReceiptText} from './account-record-view.js';

const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let current;
export const isAccountLinked=()=>!!current?.session.connected;
export function openAccount(){current?.open();}
export function holdAccountWorld(error){if(current){current.message=error?.message??'Your account world could not open. Check your account record or reload to retry.';current.lock();current.open();}}
export function accountEntryButton(signedIn=false){return `<button type="button" data-open-account>${signedIn||isAccountLinked()?'Your Second Look account':'Sign in with your Second Look account'}</button>`;}
export function bindAccountEntry(root){root.querySelectorAll('[data-open-account]').forEach(button=>button.addEventListener('click',openAccount));}

export class AccountEntry{
 constructor({diagnostics,session=new AccountSession(),prepare=prepareSecondLookSignIn,authenticate=signInSecondLook,reload=()=>location.reload(),enterEntrance=async()=>{}}={}){
  this.enterEntrance=enterEntrance;this.diagnostics=diagnostics;this.session=session;this.prepare=prepare;this.authenticate=authenticate;this.reload=reload;this.busy=false;this.locked=false;this.lastReceipts=[];
  session.onClosed=message=>{this.message=message;this.lock();this.open();};
  session.onRemoteChange=()=>{this.lock();this.open();};
  session.onStatus=({state})=>{
   this.statusLine?.replaceChildren(document.createTextNode(this.statusText()));
   if(['error','conflict','changed'].includes(state)){this.lock();this.open();}
  };
 }
 async boot(){
  try{
   const resumed=await this.session.resume();
   if(resumed){
    this.watch();
    this.context=await accountStores(this.session);
    if(new URL(location.href).searchParams.has('account'))this.open();
    return {context:this.context};
   }
  }catch(error){this.message=error.message;if(this.session.connected)this.session.status('error',error.message);this.lock();this.open();return new URL(location.href).searchParams.has('account')||ACCOUNT_WORLD_READY?{held:true}:{context:null};}
  if(new URL(location.href).searchParams.has('account')){this.lock();this.open();return {held:true};}
  return {context:null};
 }
 lock(){if(sourceContext().mode==='account'||this.diagnostics?.accountContext)clearSourceContext();if(!this.diagnostics?.accountContext)return;this.locked=true;if(this.diagnostics){this.diagnostics.accountBlocked=true;this.diagnostics.stop3D?.();this.diagnostics.setMode('Account');}document.body.classList.add('account-locked');document.getElementById('loading')?.classList.add('done');}
 watch(){
  if(this.timer)return;
  const check=async()=>{if(document.visibilityState==='hidden'||this.checking||this.busy||this.session.state==='closed')return;this.checking=true;try{await this.session.check();}catch(error){if(this.session.state!=='closed')this.session.status('error',error.message);}finally{this.checking=false;}};
  this.timer=setInterval(check,15000);this.visibility=()=>{if(document.visibilityState==='visible')check();};document.addEventListener('visibilitychange',this.visibility);
  this.beforeUnload=event=>{if(this.session.dirty||this.session.pending){event.preventDefault();event.returnValue='';}};window.addEventListener('beforeunload',this.beforeUnload);
  this.pageHide=()=>{if(this.context)this.lock();};window.addEventListener('pagehide',this.pageHide);
  this.pageShow=event=>{if(event.persisted&&this.context)this.reload();};window.addEventListener('pageshow',this.pageShow);
 }
 statusText(){return ({saved:'Saved to your Atlas account.',saving:'Saving to your Atlas account…',pending:'Changes are waiting to save.',changed:'Your world changed on another device. Reload to use it.',conflict:'Your world changed on another device. Unsaved changes remain in this tab.',closed:'Atlas session closed.',error:'Your account could not be reached. Changes are not saved.', 'signed-out':'Signed out · TEST MODE stays local.'})[this.session.state]??'Checking your account…';}
 open(){
  if(!this.dialog){
   this.dialog=document.createElement('dialog');this.dialog.className='account-dialog';this.dialog.id='atlas-account';this.dialog.setAttribute('aria-labelledby','account-title');document.body.append(this.dialog);
   this.dialog.addEventListener('cancel',e=>{e.preventDefault();this.action('entrance');});
   this.dialog.addEventListener('click',e=>{const action=e.target.closest?.('[data-account-action]')?.dataset.accountAction;if(action)this.action(action);});
   this.dialog.addEventListener('submit',e=>{if(e.target.id==='account-name-form'){e.preventDefault();this.action('name',e.target.elements.name.value);}});
  }
  this.render();if(!this.dialog.open)this.dialog.showModal();
  if(!this.session.connected&&!this.sdk&&!this.preparing){this.preparing=true;this.prepare().then(sdk=>{this.sdk=sdk;}).catch(error=>{this.message=error.message;}).finally(()=>{this.preparing=false;this.render();});}
 }
 render(){
  if(!this.dialog)return;
  const s=this.session,signed=s.connected,problem=['error','conflict','changed'].includes(s.state);
  this.dialog.innerHTML=`<header><h2 id="account-title">${signed?'Your Second Look account':'Sign in with your Second Look account'}</h2>${this.locked?'':'<button type="button" aria-label="Close account panel" data-account-action="close">×</button>'}</header>
   <button data-account-action="entrance">Back to the entrance</button>
   <p id="account-message" role="status">${esc(this.message??'')}</p>
   ${signed?`<p><strong>${s.account?'Signed in · Unverified':'Checking saved sign-in'}</strong></p><p>Sign-in confirms your Second Look account. It does not verify your age; adult-range doors stay closed.</p>
    ${!s.account?'':!s.account.confirmedName?`<form id="account-name-form"><label>${s.proposedName?'Proposed name from your account':'What name would you like to use?'}<input name="name" maxlength="40" value="${esc(s.proposedName??'')}" required autocomplete="name"></label><p>You start Named. Use this name only if it is the one you want; you can change your presentation later in your profile.</p><button type="submit">Confirm my starting name</button></form>`:`<p>Starting name confirmed: <strong>${esc(s.account.confirmedName)}</strong> · Named.</p>`}
    ${s.account?'<p data-account-world-state>Your place and settings belong to this account. Local TEST MODE records stay separate.</p>':''}
    <p id="account-save-state" role="status">${esc(this.statusText())}</p>${s.storageWarning?`<p>${esc(s.storageWarning)}</p>`:''}
    ${problem?'<button data-account-action="retry">Check account again</button>':''}${s.state==='changed'?'<button data-account-action="reload">Load the saved world</button>':''}
    <details id="account-records"><summary>Inspect account records</summary><button data-account-action="receipts">Show account receipts</button><div data-account-receipts>${this.receiptsHTML()}</div></details>
    <button data-account-action="signout">Sign out of this device</button><details id="account-revoke"><summary>Revoke Atlas link</summary><p>This closes every Atlas session for this account. Its saved world remains. Sign in again to reconnect.</p><button data-account-action="revoke">Revoke Atlas link on every device</button></details>`:
    `<p>Use your existing Second Look Google sign-in. Atlas sign-in is open to the owner's account while we prove it.</p><button data-account-action="signin" ${!this.sdk?'disabled':''}>Continue with Google</button>${!this.sdk&&!this.preparing?'<button data-account-action="prepare">Reload sign-in screen</button>':''}<p>The account starts fresh. Your local TEST MODE world stays in this browser; nothing is copied, claimed or deleted.</p>${this.lastReceipts.length?`<details><summary>Last account record</summary>${this.receiptsHTML()}</details>`:''}`}
   ${!signed?'<p data-local-world-notice>The entrance opens signed-out TEST MODE, using only the local world in this browser.</p>':''}${this.locked&&!signed?'<button data-account-action="local">Use signed-out TEST MODE</button>':''}`;
  this.statusLine=this.dialog.querySelector('#account-save-state');
  if(this.busy)this.dialog.querySelectorAll('button,input').forEach(b=>b.disabled=true);
 }
 receiptsHTML(){return this.lastReceipts.map(r=>{const v=accountReceiptText(r);return `<article><h3>${esc(v.title)}</h3><time>${esc(v.time)}</time><p>${esc(v.detail)}</p><details><summary>Record identifier</summary><code>${esc(r.id)}</code></details></article>`;}).join('');}
 async action(action,value){
  if(this.busy)return;
  if(action==='close'||action==='entrance'){
   if(this.locked&&!this.session.connected)return this.action('local');
   if(this.locked||this.session.connected&&!this.context){this.message='Check your account again or reload to reopen its entrance.';this.render();return;}
   this.busy=true;this.message='Opening your entrance…';this.render();
   try{const url=new URL(location.href);url.searchParams.delete('account');history.replaceState(null,'',url);
    await this.enterEntrance(this.context??null);this.dialog.close();
   }catch(error){this.message='The entrance could not open. '+error.message;}finally{this.busy=false;this.render();}
   return;
  }
  if(action==='reload'){this.reload();return;}
  if(action==='local'){if(!['closed','signed-out'].includes(this.session.state))return;const url=new URL(location.href);url.searchParams.delete('account');location.assign(url);return;}
  this.busy=true;this.message='';this.render();
  try{
   if(action==='prepare'){this.sdk=await this.prepare();}
   else if(action==='signin'){
    if(!this.sdk)this.sdk=await this.prepare();
    await this.authenticate(this.session,this.sdk);this.lock();this.watch();
    if(ACCOUNT_WORLD_READY){this.reload();return;}
   }else if(action==='name'){const result=await this.session.confirmName(value.trim());if(result.receipt)this.lastReceipts=[result.receipt];this.message='Your starting name is confirmed and recorded.';}
   else if(action==='receipts'){const result=await this.session.receipts();this.lastReceipts=result.receipts;}
   else if(action==='signout'||action==='revoke'){const result=await this.session[action==='signout'?'signOut':'revoke']();this.lastReceipts=[result.receipt];}
   else if(action==='retry'){if(this.session.dirty||this.session.pending)await this.session.flush();else await this.session.load();this.watch();if(this.session.connected){this.reload();return;}}
  }catch(error){this.message=error.message;if(error.code==='WORLD_CHANGED')this.session.status(this.session.dirty||this.session.pending?'conflict':'changed',error.message);if(this.session.connected)this.lock();}
  finally{this.busy=false;this.render();if(action==='receipts')this.dialog.querySelector('#account-records')?.setAttribute('open','');}
 }
 dispose(){if(this.context||this.diagnostics?.accountContext)clearSourceContext();clearInterval(this.timer);document.removeEventListener('visibilitychange',this.visibility);window.removeEventListener('beforeunload',this.beforeUnload);window.removeEventListener('pagehide',this.pageHide);window.removeEventListener('pageshow',this.pageShow);this.session.dispose();this.dialog?.remove();}
}
export async function bootAccountEntry(diagnostics,options={}){current=new AccountEntry({diagnostics,...options});return current.boot();}
