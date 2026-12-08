import test from 'node:test';
import assert from 'node:assert/strict';
import {ROOMS,createLens} from '../src/data.js';
import {STAGE_PRESETS,defaultStage,placeStage,stageMotionAllowed} from '../src/stage-presets.js';
import {atlasIntent,validateAtlasIntent,ATLAS_INTENT_SCHEMA} from '../src/atlas-intents.js';
import {createAI} from '../src/ai.js';
import {AtlasRecords} from '../src/atlas-records.js';
import {AccessStore} from '../src/access-store.js';
import {atlasActionBoundary} from '../src/atlas-action-policy.js';
import {verifyChain} from '../src/ledger.js';

async function fixture(t){
 const memory=new Map(),storage=()=>({getItem:k=>memory.get(k),setItem:(k,v)=>memory.set(k,v)});
 const access=new AccessStore(storage),records=new AtlasRecords(storage);await access.ready;
 const key='stage-'+crypto.randomUUID(),lens=access.lens({...createLens(),profileId:'stage-owner',age:34});
 ROOMS[key]={id:key,title:'Synthetic study',ownerId:lens.profileId,visibility:'hidden',layout:{model:'booth'},blocks:[],content:{}};
 t.after(()=>delete ROOMS[key]);await records.ensureStarter(lens);
 return {key,room:ROOMS[key],lens,access,records,storage,apply:(value,refs)=>access.lighting(value.place,value.preset,lens,refs)};
}

test('Four Place moods have data defaults, independent saved overrides, and safe invalid fallback',()=>{
 assert.deepEqual(Object.keys(STAGE_PRESETS),['Daylight','Evening','Gallery','Hearth']);
 assert.equal(defaultStage(ROOMS.square),'Daylight');assert.equal(defaultStage(ROOMS.boycott),'Gallery');assert.equal(defaultStage(ROOMS.market),'Evening');assert.equal(defaultStage({ownerId:'holder'}),'Hearth');
 const a={id:'a',presentation:{lighting:'Evening'}},b={id:'b',layout:{interior:{}}},lens={access:{policies:{a:{presentation:{lighting:'Hearth'}}}}};
 assert.equal(placeStage(a,lens).name,'Hearth');assert.equal(placeStage(b,lens).name,'Gallery');assert.equal(placeStage(a,{}).name,'Evening');
 assert.equal(placeStage({id:'a',presentation:{lighting:'__proto__'}},{access:{policies:{a:{presentation:{lighting:'constructor'}}}}}).name,'Daylight');
});

test('Spoken lighting uses the current Place through local ai.request, never the paid Docent route',async()=>{
 const brain=createAI({transport:{eligible:()=>true,request:()=>assert.fail('no live call')}});
 const result=await brain.request({job:'guide',agentId:'atlas',schema:ATLAS_INTENT_SCHEMA,context:{place:{key:'owned-place'},blocks:[],action:'personal-intent',question:'make it evening'}});
 assert.deepEqual(result.proposal,{kind:'lighting',place:'owned-place',preset:'Evening'});
 for(const [words,preset] of [['Please make this room gallery.','Gallery'],['set the lighting to daylight','Daylight'],['switch the mood to hearth','Hearth']])assert.equal(atlasIntent(words,{place:'owned-place'}).preset,preset);
 assert.equal(atlasIntent('make it evening').kind,'clarify');assert.notEqual(atlasIntent('Where is the evening market?',{place:'owned-place'}).kind,'lighting');
 assert.throws(()=>validateAtlasIntent({kind:'lighting',place:'a',preset:'Sunset'}),/Choose/);assert.throws(()=>validateAtlasIntent({kind:'lighting',place:'a',preset:'Evening',ownerId:'invented'}),/Invalid/);
});

test('A private owner request changes only Place presentation and appends linked receipts, surviving reload',async t=>{
 const f=await fixture(t),{room,key,lens,access,records,apply}=f;
 await access.record(key,lens,'synthetic_prior_record',{unchanged:true});
 const contents=structuredClone(room),old=structuredClone(access.data.ledgers[key]),personal=structuredClone(lens.limits),value=atlasIntent('make it evening',{place:key});
 const p=await records.propose(lens,value,'make it evening');assert.equal(placeStage(room,lens).name,'Hearth');
 const done=await records.confirmRequested(lens,p.id,apply),receipt=access.data.ledgers[key].at(-1);
 assert.equal(placeStage(room,lens).name,'Evening');assert.equal(receipt.action,'place_lighting_changed');assert.equal(receipt.diff.from,'Hearth');assert.equal(receipt.diff.to,'Evening');
 assert.equal(receipt.diff.proposalReceipt,p.receipt);assert.equal(receipt.diff.confirmationReceipt,done.confirmationReceipt);assert.equal(done.result.receipt,receipt.hash);
 assert.deepEqual(room,contents);assert.deepEqual(lens.limits,personal);assert.deepEqual(access.data.ledgers[key].slice(0,old.length),old);
 const restored=new AccessStore(f.storage);await restored.ready;assert.equal(placeStage(room,restored.lens(lens)).name,'Evening');
 assert((await verifyChain(access.data.ledgers[key])).valid);assert((await verifyChain(records.read().receipts)).valid);
});

test('Public lighting changes ask at the edge; a private helper alone is not an audience',async t=>{
 const {room,key,lens,access,records,apply}=await fixture(t),value={kind:'lighting',place:key,preset:'Evening'};
 access.data.grants.push({room:key,kind:'helper',to:{person:'docent'},scope:'look'});assert.equal(atlasActionBoundary(value,lens).ask,false);
 access.data.grants.push({room:key,kind:'invite',to:{person:'another-holder'},scope:'enter'});assert.equal(atlasActionBoundary(value,lens).ask,true);
 access.data.grants.pop();room.visibility='public';const p=await records.propose(lens,value,'make it evening');
 await assert.rejects(records.confirmRequested(lens,p.id,apply),/edge/);assert.equal(placeStage(room,lens).name,'Hearth');
 await records.confirm(lens,p.id,apply);assert.equal(placeStage(room,lens).name,'Evening');
});

test('Lighting rechecks Build scope, revocation, changed initiative and stale Place presentation',async t=>{
 for(const change of ['revoke','suggest','initiative','presentation']){
  const {key,lens,access,records,apply}=await fixture(t),p=await records.propose(lens,{kind:'lighting',place:key,preset:'Evening'},'make it evening');
  if(change==='revoke')await records.revoke(lens,records.state(lens).grants[0].id);
  if(change==='suggest')await records.narrow(lens,records.state(lens).grants[0].id,{areas:['build'],scope:'suggest'});
  if(change==='initiative'){const e=await records.propose(lens,atlasIntent('Be Quiet for Build'),'Be Quiet for Build');await records.confirmRequested(lens,e.id);}
  if(change==='presentation')await access.lighting(key,'Daylight',lens);
  await assert.rejects(records.confirmRequested(lens,p.id,apply),/grant|changed/);
  assert.notEqual(placeStage(ROOMS[key],lens).name,'Evening');
 }
});

test('Lighting cannot edit another holder, a Preview-as view, or an agent-owned impersonation',async t=>{
 const {key,lens,access,records}=await fixture(t),value={kind:'lighting',place:key,preset:'Evening'};
 for(const other of [{...lens,profileId:'not-owner',playAs:'owner'},{...lens,preview:true},{...lens,isAgent:true}]){
  await assert.rejects(async()=>records.propose(other,value,'make it evening'),/own|profile/);
  await assert.rejects(access.lighting(key,'Evening',other),/owner/);
 }
});

test('Ambient motion stays off in galleries, reduced motion, interiors and either zero Sensory dial or hard ceiling',()=>{
 const lens={limits:{sensory:{amount:1,graphicness:1}}};
 assert.equal(stageMotionAllowed(STAGE_PRESETS.Daylight,lens),true);
 for(const options of [{reduced:true},{interior:true}])assert.equal(stageMotionAllowed(STAGE_PRESETS.Daylight,lens,options),false);
 assert.equal(stageMotionAllowed(STAGE_PRESETS.Gallery,lens),false);
 for(const axis of ['amount','graphicness']){
  assert.equal(stageMotionAllowed(STAGE_PRESETS.Hearth,{limits:{sensory:{...lens.limits.sensory,[axis]:0}}}),false);
  assert.equal(stageMotionAllowed(STAGE_PRESETS.Hearth,{...lens,hard:{sensory:{amount:null,graphicness:null,[axis]:0}}}),false);
 }
});
