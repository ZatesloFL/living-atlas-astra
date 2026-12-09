import assert from 'node:assert/strict';
import test from 'node:test';
import {Builder,BUILDER_STORAGE} from '../src/builder.js';
import {registerProjection} from '../src/build-projection.js';
import {templateRoomIdentity} from '../src/builder-template-structure.js';
import {EDGES,PRESETS,ROOMS} from '../src/data.js';
import {verifyChain} from '../src/ledger.js';
import {TEMPLATE_PRESETS} from '../src/template-presets.js';

function workspace(t) {
  const key='templates-'+crypto.randomUUID(),profileId=key+'-owner';
  const lens={...structuredClone(PRESETS.Adult),profileId,age:35,depth:'Deep',
    show:{real:true,pseudonym:true,anonymous:true,agent:true},identity:{display:'real',backing:'verified'}};
  registerProjection({projection:{schemaVersion:2,rootPlaceId:key,rooms:[{placeId:key,parentPlaceId:null,
    layout:{kind:'courtyard'},pathIds:[],pieces:[],behaviors:[]}]},changes:[
    {op:'create',kind:'Place',ref:{placeId:key},fields:{title:'Synthetic template courtyard',visibility:'hidden'}}
  ]},{ownerId:profileId});
  const base=ROOMS[key],store=new Map(),disk={getItem:name=>store.get(name)??null,setItem:(name,value)=>store.set(name,value)};
  const reset=()=>{
    for(const name of Object.keys(ROOMS))if(name.startsWith(key+'/'))delete ROOMS[name];
    for(let i=EDGES.length-1;i>=0;i--)if(EDGES[i].id.startsWith(key+'/'))EDGES.splice(i,1);
    ROOMS[key]=base;
  };
  t.after(()=>{reset();delete ROOMS[key];});
  return {key,lens,disk,reset,builder:new Builder({storage:()=>disk})};
}

async function publish(builder,key,lens) {
  await builder.preview(key,lens,lens);
  return builder.publish(key,lens);
}

test('a Room preset publishes through a Place and Path, and the draft stores relative anchors without absolute transforms',async t=>{
  const {key,lens,disk,reset,builder}=workspace(t);
  const preset=TEMPLATE_PRESETS['reading-room'];
  const {pieces:[shell]}=await builder.add(key,lens,'template-room',{
    position:[0,0,-3],settings:{...preset.room,title:preset.title,templateId:preset.id},label:preset.title});
  const {placeId,pathId}=templateRoomIdentity(key,shell.id);
  assert.equal(ROOMS[placeId],undefined);
  await publish(builder,key,lens);
  assert.equal(ROOMS[placeId].presentation.lighting,'Hearth');
  assert.equal(EDGES.find(edge=>edge.id===pathId).to,placeId);
  assert.deepEqual(builder.open(placeId,lens).pieces.map(piece=>piece.kind),['surface','shelf']);
  const {pieces}=await builder.add(placeId,lens,'pinboard',{position:[.9,0,-1.9],settings:{width:.8}});
  const board=pieces.at(-1);
  assert.equal(board.anchor.posture,'wall');
  assert.equal(board.anchor.wall,'back');
  assert.equal(board.transform.position[2],-2);
  const saved=JSON.parse(disk.getItem(BUILDER_STORAGE)).drafts[placeId].pieces.find(piece=>piece.id===board.id);
  assert.deepEqual(saved.anchor,board.anchor);
  assert.equal(Object.hasOwn(saved,'transform'),false);
  await publish(builder,placeId,lens);
  await builder.update(key,lens,shell.id,{settings:{width:5.5,depth:5.8}});
  await publish(builder,key,lens);
  assert.equal(ROOMS[placeId].builderFixtures.find(piece=>piece.id===board.id).position[1],-2.9);
  reset();
  const reopened=new Builder({storage:()=>disk});
  await reopened.recover(lens);
  assert.deepEqual(reopened.open(placeId,lens).pieces.find(piece=>piece.id===board.id).anchor,board.anchor);
  assert.equal(EDGES.filter(edge=>edge.id===pathId).length,1);
  assert.equal((await verifyChain(JSON.parse(disk.getItem(BUILDER_STORAGE)).receipts)).valid,true);
});

test('a Room resize that displaces an occupied fixture leaves its published pose intact',async t=>{
  const {key,lens,builder}=workspace(t);
  const {pieces:[shell]}=await builder.add(key,lens,'template-room',{position:[0,0,-5],settings:{width:6,depth:6}});
  await publish(builder,key,lens);
  const {placeId}=templateRoomIdentity(key,shell.id);
  await builder.add(placeId,lens,'pinboard',{position:[0,0,-2.9],settings:{width:3}});
  await builder.add(placeId,lens,'pinboard',{position:[2,0,-2.9],settings:{width:2.4}});
  await publish(builder,placeId,lens);
  const {roomChecks}=await builder.update(key,lens,shell.id,{settings:{width:3}});
  assert.equal(roomChecks[0].conflicts.length,1);
  await assert.rejects(publish(builder,key,lens),/leaves pieces without room/);
  assert.equal(ROOMS[placeId].layout.interior.width,6);
  assert.equal(ROOMS[placeId].builderFixtures.length,2);
});
