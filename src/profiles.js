import {privateReveals} from './lens-reveals.js';
import {presentationRequest,publicName} from './profile-presentation.js';
import {rememberAccounts,accountSnapshot} from './account-state.js';
import {standingPreferences} from './standing-policy.js';
import {asPair,asHard,validPair} from './scores.js';
import {discoveryDefaults,discoveryState} from './discovery-state.js';
import {PRESETS,DIMENSIONS} from './data.js';
import {appendEntry,verifyChain} from './ledger.js';
import {unsetDials,personalPair} from './lens-state.js';
import {changedLens,lensBasis} from './lens-proposals.js';
import {AtlasRecords,STARTER_GRANT_LINE} from './atlas-records.js';
export const STORAGE_KEY='living-atlas.profiles.v4';
export const GROUPS=[['family','Family','made'],['writing-circle','Writing circle','made'],['tallahassee-resident','Verified Tallahassee resident','credential'],['neighborhood','My neighborhood','credential']];
const clone=value=>structuredClone(value);
export function makeProfile(name,extra={}){
  return {id:crypto.randomUUID(),name,identity:{display:'real',backing:'none'},age:18,preset:null,limits:unsetDials(),hard:unsetDials(),show:{real:true,pseudonym:true,anonymous:true,agent:true},trustFrom:'Author',depth:'Standard',form:'3d',stylePreset:'Studio',acceptedLayers:[],layerConsents:{},layerMode:'Core only',layerTypes:['More detail','Counterpoint','Expert deep-dive','Viewpoint','Remix'],itemStyles:{},discovery:discoveryDefaults(),standingPreferences:standingPreferences(),groups:[],playAs:'visitor',isAgent:false,isTest:false,...extra};
}
export function seedProfiles(){
  const base=(id,name,preset,extra={})=>makeProfile(name,{id,seed:true,isTest:true,preset,limits:clone(PRESETS[preset].limits),hard:clone(PRESETS[preset].hard),...extra});
  return [base('seed-me','Me','Adult',{identity:{display:'real',backing:'verified'},age:35}),base('seed-verified','Verified adult','Adult',{identity:{display:'real',backing:'verified'},age:25}),base('seed-visitor','Unverified visitor','Teen',{identity:{display:'anonymous',backing:'none'},age:25}),base('seed-child','Under-13 rejection fixture','Kids',{identity:{display:'anonymous',backing:'none'},age:10}),base('seed-agent','An agent','Adult',{identity:{display:'pseudonym',backing:'verified'},age:25,isAgent:true})];
}
function sanitize(p){
  if(!p||typeof p.id!=='string'||typeof p.name!=='string'||!p.name.trim()||!Number.isFinite(p.age))return null;
  const out=makeProfile(p.name.trim().slice(0,40));out.id=p.id.slice(0,100);out.age=Math.max(0,Math.min(120,Math.floor(p.age)));out.seed=seedIds.has(out.id);if(out.id==='seed-child')out.name='Under-13 rejection fixture';
  out.identity={display:['anonymous','pseudonym','real'].includes(p.identity?.display)?p.identity.display:'anonymous',backing:p.identity?.backing==='verified'?'verified':'none',...(typeof p.identity?.pseudonym==='string'&&p.identity.pseudonym.trim()?{pseudonym:p.identity.pseudonym.trim().slice(0,40)}:{})};
  out.preset=[...Object.keys(PRESETS),'Custom'].includes(p.preset)?p.preset:null;
  for(const [k] of DIMENSIONS){const l=personalPair(p.limits?.[k]),h=personalPair(p.hard?.[k]);out.limits[k]=validPair(l,{nullable:true})?l:unsetDials()[k];out.hard[k]=validPair(h,{nullable:true})?h:unsetDials()[k];}
  if(p.homePlaceId==='home/'+p.id){out.homePlaceId=p.homePlaceId;out.arrivalId=p.arrivalId;}
  out.dialsMigrated=p.dialsMigrated||Object.values(p.limits??{}).some(v=>typeof v==='number');
  for(const k of ['real','pseudonym','anonymous','agent'])out.show[k]=p.show?.[k]!==false;
  for(const [k,values] of Object.entries({trustFrom:['Author','Vouched','Academic','Community'],depth:['Glance','Standard','Deep'],form:['3d','card','page','narration','text'],stylePreset:['Studio','Documentary','Gallery','Kids'],layerMode:['Core only','Vouched','Everything'],playAs:['visitor','owner']}))if(values.includes(p[k]))out[k]=p[k];
  out.discovery=discoveryState(p.discovery);out.standingPreferences=standingPreferences(p.standingPreferences);
  out.groups=Array.isArray(p.groups)?p.groups.filter(k=>GROUPS.some(g=>g[0]===k)):[];
  out.acceptedLayers=Array.isArray(p.acceptedLayers)?p.acceptedLayers.filter(k=>typeof k==='string').slice(0,200):[];
  out.layerTypes=Array.isArray(p.layerTypes)?p.layerTypes.filter(t=>['More detail','Counterpoint','Expert deep-dive','Viewpoint','Remix'].includes(t)):out.layerTypes;out.itemStyles=p.itemStyles&&typeof p.itemStyles==='object'?clone(p.itemStyles):{};
  out.lensReveals=privateReveals(p.lensReveals);
  out.layerConsents=p.layerConsents&&typeof p.layerConsents==='object'?clone(p.layerConsents):{};out.isAgent=!!p.isAgent;out.isTest=out.seed||!!p.isTest||out.identity.backing==='verified'||out.groups.length>0||out.playAs==='owner';return out;
}
const seedIds=new Set(['seed-me','seed-verified','seed-visitor','seed-child','seed-agent']);
export class ProfileStore {
  constructor(storage=()=>globalThis.localStorage){
    this.storage=storage;this.profiles=seedProfiles();this.activeId=null;this.regularId=null;this.completed=false;this.override=null;this.entries=[];this.storageWarning='';this.queue=Promise.resolve();
    try{
      const raw=this.storage()?.getItem(STORAGE_KEY);
      if(raw){const data=JSON.parse(raw);if(data.version!==1||!Array.isArray(data.profiles))throw new Error('Unsupported profile data');
        const seen=new Set();const saved=data.profiles.map(sanitize).filter(p=>p&&!seen.has(p.id)&&seen.add(p.id));
        this.profiles=[...this.profiles.filter(p=>!saved.some(s=>s.id===p.id)),...saved];
        this.activeId=this.profiles.some(p=>p.id===data.activeId)?data.activeId:null;
        this.regularId=this.profiles.some(p=>p.id===data.regularId&&!p.isTest)?data.regularId:null;
        this.completed=!!data.completed&&!!this.activeId;this.entries=Array.isArray(data.entries)?data.entries:[];
      }
    }catch{this.storageWarning='Saved settings could not be read. Set up a fresh local profile to continue.';}
    rememberAccounts(this.profiles);
    this.ready=verifyChain(this.entries).then(result=>{this.chain=result;return result;}).catch(()=>{this.chain={valid:false,count:this.entries.length};return this.chain;});
    this.atlasRecords=new AtlasRecords(storage);this.grantReady=this.ready.then(result=>result.valid?this.entryGrant():null);
  }
  async entryGrant(profile=this.active()){
    if(!profile||profile.isAgent||profile.age<13)return {created:false};
    try{const result=await this.atlasRecords.ensureStarter({...profile,profileId:profile.id});if(result.created)this.starterNotice=STARTER_GRANT_LINE;return result;}
    catch(error){this.grantWarning='Atlas could not record its starter: '+error.message;return {created:false,error:this.grantWarning};}
  }
  active(){return this.profiles.find(p=>p.id===this.activeId);}
  current(){rememberAccounts(this.profiles);const base=this.active()??makeProfile('Profile not set up',{age:0});return {...clone(base),...clone(this.override??{}),identity:{...base.identity,...this.override?.identity},accountState:accountSnapshot(base),profileId:base.id,profileName:publicName(base),viewAs:(this.override?.isAgent??base.isAgent)?'agent':'profile',testMode:this.testActive()};}
  testActive(){const p=this.active();return !!this.override||!!p?.isTest||p?.identity.backing==='verified'||p?.playAs==='owner'||!!p?.groups.length;}
  persist(){
    rememberAccounts(this.profiles);
    try{const storage=this.storage();if(!storage)throw new Error('Storage unavailable');storage.setItem(STORAGE_KEY,JSON.stringify({version:1,completed:this.completed,profiles:this.profiles,activeId:this.activeId,regularId:this.regularId,entries:this.entries}));this.storageWarning='';return true;}
    catch{this.storageWarning='This browser blocked saving. Changes and receipts are kept for this session only.';return false;}
  }
  transact(operation){const job=this.queue.then(async()=>{await this.ready;if(!this.chain.valid)throw new Error('Saved receipts failed verification. They have been preserved; profile switching is disabled.');return operation();});this.queue=job.catch(()=>{});return job;}
  async record(action,diff){return appendEntry(this.entries,this.activeId??'new-visitor',action,diff);}
  setup({id,name,age,preset,limits,hard,depth,form,display,homePlaceId,arrivalId}){return this.transact(async()=>{
    if(!Number.isInteger(age)||age<0||age>120)throw new Error('Enter an age from 0 to 120.');
    const existing=id&&this.profiles.find(p=>p.id===id);
    if(existing){
      if(!homePlaceId||existing.homePlaceId===homePlaceId)return existing;
      const claimed=this.arrivalRecords?.starter(id);
      if(homePlaceId!=='home/'+id||claimed?.projection.rootPlaceId!==homePlaceId||claimed.id!=='arrival-'+arrivalId)throw new Error('Claim this profile’s starter before attaching its home.');
      await this.record('profile_starter_attached',{profile:id,homePlaceId,arrivalId});
      Object.assign(existing,{homePlaceId,arrivalId});
      for(const [key,value] of Object.entries({preset,limits,hard,depth,form}))if(value!==undefined)existing[key]=clone(value);
      this.override=null;this.persist();await this.entryGrant(existing);return existing;
    }
    const base=PRESETS[preset];const p=makeProfile(name?.trim().slice(0,40)||'My visit',{...(id?{id}:{}),age,preset:preset??null,limits:clone(limits??base?.limits??unsetDials()),hard:clone(hard??base?.hard??unsetDials()),depth,form,identity:{display:'real',backing:'none'},...(homePlaceId?{homePlaceId,arrivalId}:{} )});
    await this.record('profile_created',{profile:p.id,name:p.name,presentation:{display:'real',origin:'starting presentation',chosen:false}});await this.record('profile_switched',{from:this.activeId,to:p.id});
    this.profiles.push(p);this.activeId=this.regularId=p.id;this.completed=true;this.override=null;this.persist();await this.entryGrant(p);return p;
  });}
  rememberReveal(choice){return this.transact(async()=>{
    const profile=this.active();if(!profile||this.override||profile.isAgent)throw new Error('Use your own profile to remember this Lens choice.');
    const checked=privateReveals([choice]);if(!checked.length)throw new Error('A temporary peek is never saved.');
    profile.lensReveals=privateReveals([...(profile.lensReveals??[]).filter(c=>c.subject!==choice.subject||c.place!==choice.place),choice]);
    // Private profile storage only: no Place receipt, owner identity or event.
    this.persist();return profile;
  });}
  switchProfile(id){return this.transact(async()=>{
    const next=this.profiles.find(p=>p.id===id);if(!next)throw new Error('Profile not found.');
    await this.record('profile_switched',{from:this.activeId,to:id,clearedOverrides:!!this.override});
    this.activeId=id;this.override=null;if(!next.isTest)this.regularId=id;this.persist();await this.entryGrant(next);return next;
  });}
  saveAs(name){return this.transact(async()=>{
    if(!name?.trim())throw new Error('Give the profile a name.');
    const p=sanitize({...this.current(),id:crypto.randomUUID(),name:name.trim(),identity:{...this.current().identity,display:'real'},seed:false,isTest:this.testActive()});
    await this.record('profile_created',{profile:p.id,name:p.name,copiedFrom:this.activeId,presentation:{display:'real',origin:'starting presentation',chosen:false}});await this.record('profile_switched',{from:this.activeId,to:p.id});
    this.profiles.push(p);this.activeId=p.id;this.override=null;if(!p.isTest)this.regularId=p.id;this.persist();await this.entryGrant(p);return p;
  });}
  rename(id,name){return this.transact(async()=>{const p=this.profiles.find(p=>p.id===id);if(!p||p.seed)throw new Error('Built-in profiles keep their names. Save a copy to rename it.');if(!name?.trim())throw new Error('Give the profile a name.');await this.record('profile_renamed',{id,from:p.name,to:name.trim().slice(0,40)});p.name=name.trim().slice(0,40);this.persist();});}
  remove(id){return this.transact(async()=>{const p=this.profiles.find(p=>p.id===id);if(!p||p.seed)throw new Error('Built-in profiles cannot be deleted.');
    await this.record('profile_deleted',{id,name:p.name});this.profiles=this.profiles.filter(p=>p.id!==id);
    if(this.activeId===id){const next=this.profiles.find(p=>!p.seed&&!p.isTest)??this.profiles.find(p=>!p.seed);if(next)await this.record('profile_switched',{from:id,to:next.id});this.activeId=next?.id??null;this.override=null;this.completed=!!next;}
    if(this.regularId===id)this.regularId=this.profiles.find(p=>!p.seed&&!p.isTest)?.id??null;this.persist();
  });}
  applyLensProposal(changes,{holder,basis,proposalReceipt,confirmationReceipt}){return this.transact(async()=>{
    const current=this.current();if(this.activeId!==holder||lensBasis(current)!==basis)throw new Error('The active profile or Lens changed before confirmation could apply.');
    const next=changedLens(current,changes),receipt=await this.record('lens_changed',{before:current.limits,after:next.limits,proposalReceipt,confirmationReceipt,source:'Atlas'});
    this.active().limits=clone(next.limits);this.active().preset='Custom';const persisted=this.persist();return {receipt:receipt.hash,persisted};
  });}
  preferences(lens){const p=this.active();if(!p)return;for(const key of ['preset','limits','hard','show','trustFrom','depth','form','stylePreset','acceptedLayers','layerMode','layerTypes','itemStyles','layerConsents','discovery','standingPreferences'])if(lens[key]!==undefined)p[key]=clone(lens[key]);this.persist();}
  changePresentation(words){const intent=presentationRequest(words,this.active()?.identity);return this.setDisplay(intent.display,{pseudonym:intent.pseudonym,words});}
  setDisplay(display,{pseudonym,words='Profile inspector'}={}){return this.transact(async()=>{
    const p=this.active();if(!p||!['anonymous','pseudonym','real'].includes(display))throw new Error('Choose a supported presentation in your active profile.');
    const name=(pseudonym??p.identity.pseudonym??'').trim();if(display==='pseudonym'&&(!name||name.length>40))throw new Error('Choose the persistent name you want people to see.');
    const before=clone(p.identity),after={...before,display,...(name?{pseudonym:name}:{})};
    await this.record('presentation_changed',{profile:p.id,before,after,words});p.identity=after;this.override=null;this.persist();return p;
  });}
  offerPresentation(context){return this.transact(async()=>{const p=this.active();if(!p||this.entries.some(e=>e.action==='presentation_offered'&&e.diff.profile===p.id))return false;await this.record('presentation_offered',{profile:p.id,context,source:'Atlas',gate:false});this.persist();return true;});}

  setOverride(changes){this.override={...this.override,...clone(changes),identity:{...this.current().identity,...changes.identity}};}
  async exitTest(){if(this.active()?.isTest){if(this.regularId)return this.switchProfile(this.regularId);this.completed=false;this.activeId=null;this.override=null;this.persist();return;}this.override=null;this.persist();}
}
