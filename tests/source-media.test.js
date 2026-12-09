import test from 'node:test';
import assert from 'node:assert/strict';
import {ROOMS,createLens} from '../src/data.js';
import {blockHTML} from '../src/block-renderer.js';
import {heroHTML} from '../src/presentation.js';
import {formatRecordDate} from '../src/record-display.js';
import {configureSourceMedia,readHostedModel,readHostedPhotoPreview,sourceBadgeHTML,videoReference,videoReferenceHTML} from '../src/source-media.js';

const l={...createLens(),profileId:'media-owner',depth:'Deep'};
const source={sourceId:'test-source',itemId:'test-item',label:'Source fixture',rights:'rights-reserved',mode:'live',status:'ready'};
const block={id:'live-fixture',type:'image',importance:'core',body:'Stale source body',reps:{image:'https://example.invalid/stale.jpg',alt:'Stale source art'},source};

test('Video embeds allowlist YouTube and Vimeo and defer host traffic until activation',()=>{
 const youtube=videoReference('https://youtu.be/dQw4w9WgXcQ?t=5');
 assert.deepEqual(youtube,{provider:'YouTube',id:'dQw4w9WgXcQ',url:'https://www.youtube.com/watch?v=dQw4w9WgXcQ',embedURL:'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ'});
 assert.equal(videoReference('https://vimeo.com/123456/a2ca32e')?.embedURL,'https://player.vimeo.com/video/123456?h=a2ca32e');
 for(const value of ['https://youtube.com.attacker.invalid/watch?v=dQw4w9WgXcQ','https://user@youtu.be/dQw4w9WgXcQ','https://youtube.com:3000/watch?v=dQw4w9WgXcQ','https://example.net/movie.mp4','javascript:alert(1)']){
  assert.equal(videoReference(value),null,value);
 }
 const html=videoReferenceHTML({type:'video',source,reps:{video:youtube.url}});
 assert.match(html,/data-source-player="https:\/\/www.youtube-nocookie.com\/embed\//);
 assert.doesNotMatch(html,/<iframe|<video|\ssrc=/);
});

test('A dead or revoked reference shows its state without a stale body, representation, or source link',()=>{
 const room={...ROOMS.studio,presentation:{heroBlock:'live-fixture'}};
 for(const status of ['unavailable','revoked']){
  const changed={...block,source:{...source,status,url:'https://example.invalid/source'}};
  const html=blockHTML(changed,room,l,{approved:true});
  assert.match(html,status==='revoked'?/Source access was revoked/:/Source reference is unavailable/);
  assert.doesNotMatch(html,/Stale source|example.invalid/);
  const hero=heroHTML({...room,blocks:[changed]},l,{approved:true});
  assert.match(hero,status==='revoked'?/Source access was revoked/:/Source reference is unavailable/);
  assert.doesNotMatch(hero,/Stale source|example.invalid/);
 }
});

test('Hosted photos show upload date and a private byte-read control to their owner',()=>{
 const hosted={...block,body:'Your photo',sourceMedia:{kind:'image'},source:{...source,kind:'upload',owner:'media-owner',uploadedAt:'2026-11-24T14:00:00.000Z',mode:'snapshot'}};
 const html=blockHTML(hosted,ROOMS.studio,l,{approved:true});
 assert.ok(html.includes('uploaded copy, as of '+formatRecordDate(hosted.source.uploadedAt)));
 assert.doesNotMatch(html,/Synced 2026-11-24/);
 assert.match(html,/data-managed-source="image"/);
 assert.match(html,/Open original photo/);
 assert.doesNotMatch(html,/example.invalid|\ssrc=/);
 assert.equal(blockHTML(hosted,ROOMS.studio,{...l,profileId:'other'},{approved:true}),'');
 assert.equal(blockHTML(hosted,ROOMS.studio,{...l,isAgent:true},{approved:true}),'');
});

test('A source badge shows a readable sync time and keeps the linked source without its item key',()=>{
 const syncedAt='2026-11-28T05:52:22.990Z';
 const html=sourceBadgeHTML({...block,source:{...source,syncedAt,url:'https://example.invalid/record'}});
 assert.match(html,/Source fixture/);
 assert.match(html,/href="https:\/\/example.invalid\/record"/);
 assert.match(html,/Synced [^·]+2026/);
 assert.ok(!html.includes(syncedAt));
 assert.doesNotMatch(html,/test-item/);
});

test('3D requests only the sized hosted preview after checking current source rights and availability',async()=>{
 const hosted={...block,source:{...source,kind:'upload',owner:'media-owner'}};
 const bytes=new Blob(['preview fixture'],{type:'image/jpeg'});
 const calls=[];
 configureSourceMedia({fetchBytes:async payload=>{calls.push(payload);return bytes;}});
 try {
  await assert.rejects(readHostedPhotoPreview(hosted,ROOMS.studio,{...l,profileId:'other'}),/unavailable/);
  await assert.rejects(readHostedPhotoPreview({...hosted,source:{...hosted.source,status:'deleted'}},ROOMS.studio,l),/unavailable/);
  await assert.rejects(readHostedPhotoPreview(hosted,ROOMS.studio,l,{signal:AbortSignal.abort()}),{name:'AbortError'});
  assert.deepEqual(calls,[]);
  assert.equal(await readHostedPhotoPreview(hosted,ROOMS.studio,l),bytes);
  assert.equal(calls.length,1);
  const [{signal,...attribution}]=calls;
  assert.ok(signal instanceof AbortSignal);
  assert.deepEqual(attribution,{placeId:ROOMS.studio.id,sourceId:'test-source',itemId:'test-item',variant:'preview'});
 } finally {configureSourceMedia();}
});

test('Hosted model redraw retries transfer contention and stops when the scene loses access',async()=>{
 const hosted={...block,type:'model',sourceMedia:{kind:'model'},source:{...source,kind:'upload',owner:'media-owner'}};
 const bytes=new Blob(['model fixture'],{type:'model/gltf-binary'});
 const busy=Object.assign(new Error('Transfer pending'),{code:'TRANSFER_PENDING'});
 let reads=0;
 configureSourceMedia({fetchBytes:async ({variant})=>{
  assert.equal(variant,'original');
  if(++reads===1)throw busy;
  return bytes;
 }});
 try {
  assert.equal(await readHostedModel(hosted,ROOMS.studio,l),bytes);
  assert.equal(reads,2);
  const controller=new AbortController();
  configureSourceMedia({fetchBytes:async ()=>{
   reads++;
   controller.abort();
   throw busy;
  }});
  await assert.rejects(readHostedModel(hosted,ROOMS.studio,l,{signal:controller.signal}),{name:'AbortError'});
  assert.equal(reads,3);
  configureSourceMedia({fetchBytes:async ()=>{reads++;throw Object.assign(new Error('Deleted'),{code:'MEDIA_UNAVAILABLE'});}});
  await assert.rejects(readHostedModel(hosted,ROOMS.studio,l),/Deleted/);
  assert.equal(reads,4);
  let allowed=true;
  configureSourceMedia({canRead:()=>allowed,fetchBytes:async ()=>{reads++;allowed=false;throw busy;}});
  await assert.rejects(readHostedModel(hosted,ROOMS.studio,l),/unavailable/);
  assert.equal(reads,5);
 } finally {configureSourceMedia();}
});
