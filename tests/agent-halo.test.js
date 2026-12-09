import test from 'node:test';import assert from 'node:assert/strict';
import {Staff} from '../src/staff.js';import {AccessStore} from '../src/access-store.js';import {seedProfiles} from '../src/profiles.js';import {ROOMS} from '../src/data.js';
import {agentGrant,agentActing,agentGrantReceipts,haloMarker,haloSubject,haloBrightness,HALO_COLOUR} from '../src/agent-halo.js';
import {drawAgentHalo,updateAgentHalos} from '../src/agent-halo-world.js';import * as THREE from '../vendor/three/three.module.min.js';
const memory=()=>{const map=new Map();return {getItem:k=>map.get(k),setItem:(k,v)=>map.set(k,v)};};
test('The helper receipt projection exposes its grant lifecycle without attendance or other helpers',async()=>{
 const store=new AccessStore(()=>memory()),staff=new Staff(store);await staff.ready;
 const grant=store.data.grants.find(g=>g.to.person==='docent-silver'&&g.room===ROOMS.boycott.id),owner={profileId:'sample-place-owner',playAs:'owner'};
 await store.record('boycott',{profileId:'PRIVATE VISITOR'},'visit_entered',{grant:grant.id,question:'PRIVATE QUESTION'});
 await store.grant('boycott',{person:'OTHER HELPER'},'look',null,owner);
 await store.revoke(grant.id,owner);
 const receipts=agentGrantReceipts('docent-silver','boycott',store.data,ROOMS);
 assert.deepEqual(receipts.map(e=>e.label),['Grant issued','Grant revoked']);assert.equal(receipts[0].grant,grant.id);assert.ok(receipts.every(e=>e.time&&e.hash));
 assert.doesNotMatch(JSON.stringify(receipts),/PRIVATE|OTHER HELPER/);assert.deepEqual(agentGrantReceipts('fake','boycott',store.data,ROOMS),[]);
});
test('Only a registered helper with a current personal grant can wear the system Halo; user styles never tint it',async()=>{
 const store=new AccessStore(()=>memory()),staff=new Staff(store);await staff.ready;const lens=store.lens({...seedProfiles()[0],profileId:'seed-me',playAs:'visitor'});
 const w={lens,scene:new THREE.Scene(),pickables:[],dynamicResources:[],placement:{style:{accent:'#ff0000',mix:1}}};
 drawAgentHalo(w,'docent-silver','boycott',1,2);assert.equal(w.halos.length,1);assert.equal(w.halos[0].mesh.material.color.getHexString(),HALO_COLOUR.slice(1));assert.equal(w.halos[0].mesh.userData.systemHalo,true);
 for(const id of ['boycott',ROOMS.boycott.id,'archive-image','fake-agent'])drawAgentHalo(w,id,'boycott',1,2);assert.equal(w.halos.length,1);
 const found=agentGrant('docent-silver','boycott',lens,ROOMS);found.grant.revokedAt=new Date().toISOString();updateAgentHalos(w,2);assert.equal(w.halos[0].mesh.visible,false);assert.equal(agentGrant('docent-silver','boycott',lens,ROOMS),null);
 for(const item of w.dynamicResources)item.dispose();
 assert.deepEqual(haloSubject(haloMarker('agent:1','home/a:2')),{agent:'agent:1',place:'home/a:2'});assert.equal(haloSubject('exhibit:boycott:agent'),null);
});
test('The Halo pulses only during a permitted request and becomes idle immediately after cancellation or a revoked grant',async()=>{
 const store=new AccessStore(()=>memory());let start,finish;const started=new Promise(r=>start=r),pending=new Promise(r=>finish=r);
 const staff=new Staff(store,{aiClient:{async request(){start();await pending;throw new DOMException('Cancelled','AbortError');}}});await staff.ready;
 const lens=store.lens({...seedProfiles()[0],profileId:'seed-me',playAs:'visitor'}),record=agentGrant('docent-silver','boycott',lens,ROOMS);
 assert.equal(agentActing(record.actor.id,'boycott',record.grant.id),false);
 const request=staff.request(record.actor.id,'boycott','answer',lens);await started;assert.equal(agentActing(record.actor.id,'boycott',record.grant.id),true);
 assert.notEqual(haloBrightness(true,0),haloBrightness(true,.5));assert.equal(haloBrightness(false,0),haloBrightness(false,.5));assert.equal(haloBrightness(true,0,true),haloBrightness(true,3,true));
 record.grant.revokedAt=new Date().toISOString();assert.equal(agentActing(record.actor.id,'boycott',record.grant.id),false);finish();await assert.rejects(request,{name:'AbortError'});assert.equal(agentActing(record.actor.id,'boycott',record.grant.id),false);
});
