// Account sessions are independent of the anonymous AI/upload holder. This
// adapter never reads localStorage and never imports source-session.js.
export const ACCOUNT_ENDPOINT='https://ftnxmuenqfqkodizyekk.supabase.co/functions/v1/atlas-account';
export const ACCOUNT_SESSION_KEY='living-atlas.account-session.v1';
const PROPOSAL_KEY=ACCOUNT_SESSION_KEY+'.name-proposal';
export const ACCOUNT_RECORD_KEYS=Object.freeze([
  'living-atlas.profiles.v4','living-atlas.arrival.v1','living-atlas.access.v4',
  'living-atlas.atlas-records.v1','living-atlas.builder.v1'
]);
const copy=value=>structuredClone(value);
const messages={
  SESSION_CLOSED:'Your Atlas session has closed. Sign in with your Second Look account again.',
  REAUTH_REQUIRED:'The Atlas link was revoked. Sign in with Second Look again to reconnect it.',
  ACCOUNT_NOT_ALLOWED:"Atlas sign-in is open to the owner's account while we prove it",
  WORLD_CHANGED:'Your world changed in another session. Reload to use that version. Unsaved changes remain in this tab.',
  WORLD_TOO_LARGE:'These account records are too large to save together.',
  NAME_REQUIRED:'Confirm your name before creating your account profile.',
  ACCOUNT_UNAVAILABLE:'Your account could not be reached. Unsaved changes remain in this tab.',
  IDENTITY_INVALID:'This sign-in could not be verified. Sign in with Second Look again.',
  IDENTITY_NOT_CONFIGURED:'Second Look sign-in is not connected yet.',
  IDENTITY_UNAVAILABLE:'Second Look sign-in could not be checked. Please try again.',
  INVALID_REQUEST:'This account change could not be saved.'
};
export class AccountError extends Error{
  constructor(code){super(messages[code]??messages.ACCOUNT_UNAVAILABLE);this.code=messages[code]?code:'ACCOUNT_UNAVAILABLE';}
}
function validWorld(value){
  if(!value||!Number.isSafeInteger(value.revision)||value.revision<0||!value.records||Array.isArray(value.records)||
    Object.entries(value.records).some(([key,record])=>!ACCOUNT_RECORD_KEYS.includes(key)||typeof record!=='string')||
    typeof value.account?.id!=='string'||value.account.assurance!=='unverified')throw new AccountError('ACCOUNT_UNAVAILABLE');
  return value;
}
export class AccountSession{
  #credential;
  constructor({fetchImpl=globalThis.fetch,sessionStorage=()=>globalThis.sessionStorage,endpoint=ACCOUNT_ENDPOINT,onStatus=()=>{},onClosed=()=>{},onRemoteChange=()=>{},debounceMs=400}={}){
    this.fetch=fetchImpl.bind(globalThis);this.sessionStorage=sessionStorage;this.endpoint=endpoint;this.onStatus=onStatus;this.onClosed=onClosed;this.onRemoteChange=onRemoteChange;this.debounceMs=debounceMs;
    this.state='signed-out';this.records={};this.revision=0;this.dirty=false;this.generation=0;this.pending=null;this.inFlight=null;
    this.storage=Object.freeze({getItem:key=>this.records[key]??null,setItem:(key,value)=>this.write(key,value),removeItem:key=>this.write(key,null)});
  }
  status(state,message=''){this.state=state;this.message=message;this.onStatus({state,message,revision:this.revision});}
  get connected(){return !!this.#credential;}
  async request(path,method='GET',data,credential=this.#credential){
    let response,payload;
    try{response=await this.fetch(this.endpoint+path,{method,mode:'cors',credentials:'omit',redirect:'error',cache:'no-store',headers:{Authorization:'Bearer '+credential,'Content-Type':'application/json'},...(data===undefined?{}:{body:JSON.stringify(data)}),signal:AbortSignal.timeout(15000)});payload=await response.json();}
    catch{throw new AccountError('ACCOUNT_UNAVAILABLE');}
    if(!response.ok){
      const error=new AccountError(payload.code);
      if(response.status===401&&path!=='/sign-in')this.closed(error.message);
      throw error;
    }
    return payload;
  }
  async signIn(firebaseIdToken){
    if(this.#credential)throw new AccountError('INVALID_REQUEST');
    const result=await this.request('/sign-in','POST',{},firebaseIdToken);
    if(!/^[a-f0-9]{64}$/.test(result.session))throw new AccountError('ACCOUNT_UNAVAILABLE');
    this.#credential=result.session;this.proposedName=result.proposedName??null;
    this.remember();
    await this.load();return {account:copy(this.account),proposedName:this.proposedName};
  }
  remember(){try{this.sessionStorage()?.setItem(ACCOUNT_SESSION_KEY,this.#credential);if(this.proposedName)this.sessionStorage()?.setItem(PROPOSAL_KEY,this.proposedName);}catch{this.storageWarning='This browser cannot remember the Atlas session. Keep this tab open; signing in again will restore your saved account world.';}}
  async resume(){
    let credential;try{credential=this.sessionStorage()?.getItem(ACCOUNT_SESSION_KEY);}catch{return false;}
    if(!credential)return false;
    if(!/^[a-f0-9]{64}$/.test(credential)){this.closed(messages.SESSION_CLOSED);throw new AccountError('SESSION_CLOSED');}
    this.#credential=credential;await this.load();
    // A cached name is a proposal only. Identity always comes from /world.
    try{if(!this.account.confirmedName)this.proposedName=this.sessionStorage()?.getItem(PROPOSAL_KEY)?.slice(0,40)??null;}catch{}
    return true;
  }
  async load(){
    if(this.dirty||this.pending)throw new AccountError('WORLD_CHANGED');
    try{
      const world=validWorld(await this.request('/world'));
      this.records=copy(world.records);this.revision=world.revision;this.account=copy(world.account);this.expiresAt=world.expiresAt;this.status('saved');
    }catch(error){if(this.state!=='closed')this.status('error',error.message);throw error;}
  }
  async confirmName(name){const result=await this.request('/name','POST',{name});this.account=copy(result.account);this.proposedName=null;try{this.sessionStorage()?.removeItem(PROPOSAL_KEY);}catch{}return result;}
  write(key,value){
    if(!ACCOUNT_RECORD_KEYS.includes(key)||value!==null&&typeof value!=='string')throw new AccountError('INVALID_REQUEST');
    if(!this.#credential||!['saved','saving','pending'].includes(this.state))throw new AccountError(this.state==='closed'?'SESSION_CLOSED':this.state==='conflict'?'WORLD_CHANGED':'ACCOUNT_UNAVAILABLE');
    if((this.records[key]??null)===value)return;
    if(value===null)delete this.records[key];else this.records[key]=value;
    this.generation++;this.dirty=true;if(!this.inFlight)this.status('pending');
    clearTimeout(this.timer);this.timer=setTimeout(()=>{this.flush().catch(()=>{});},this.debounceMs);
  }
  async flush(){
    clearTimeout(this.timer);
    if(this.inFlight)return this.inFlight;
    if(this.state==='closed')throw new AccountError('SESSION_CLOSED');
    if(this.state==='conflict')throw new AccountError('WORLD_CHANGED');
    if(!this.dirty&&!this.pending)return;
    const operation=async()=>{
      while(this.dirty||this.pending){
        this.pending??={generation:this.generation,body:{revision:this.revision,requestId:crypto.randomUUID(),records:copy(this.records)}};
        const sent=this.pending;this.status('saving');
        try{
          const result=await this.request('/world','PUT',sent.body);
          if(this.state==='closed')throw new AccountError('SESSION_CLOSED');
          this.revision=result.revision;this.savedAt=result.savedAt;this.lastReceiptId=result.receiptId;this.pending=null;this.dirty=this.generation!==sent.generation;
        }catch(error){
          if(this.state!=='closed')this.status(error.code==='WORLD_CHANGED'?'conflict':'error',error.message);
          throw error;
        }
      }
      this.status('saved');
    };
    this.inFlight=operation();try{return await this.inFlight;}finally{this.inFlight=null;}
  }
  async check(){
    if(this.state==='closed'||!this.#credential||this.inFlight)return;
    const generation=this.generation;
    const world=validWorld(await this.request('/world'));
    if(this.state==='closed'||this.inFlight||this.generation!==generation)return;
    if(world.revision!==this.revision){
      if(this.dirty||this.pending||this.inFlight){this.status('conflict',messages.WORLD_CHANGED);return;}
      // Reload/rebuild is the caller's explicit job. Never silently replace a
      // mounted catalog or discard unsaved work from a different device.
      this.status('changed','Your saved world changed on another device. Reload to use it.');this.onRemoteChange();
    }
  }
  receipts(){return this.request('/receipts');}
  async signOut(){await this.flush();const result=await this.request('/sign-out','POST',{});this.closed('Signed out. Your saved world remains with your account.');return result;}
  async revoke(){const result=await this.request('/revoke','POST',{});this.closed('Your Atlas link is revoked. Its saved world is retained.');return result;}
  closed(message){clearTimeout(this.timer);this.#credential=null;try{this.sessionStorage()?.removeItem(ACCOUNT_SESSION_KEY);this.sessionStorage()?.removeItem(PROPOSAL_KEY);}catch{}this.status('closed',message);this.onClosed(message);}
  dispose(){clearTimeout(this.timer);}
}
