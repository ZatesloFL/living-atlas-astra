import test from 'node:test';
import assert from 'node:assert/strict';
import {clearSourceContext,setSourceContext,sourceContext} from '../src/source-context.js';
import {connectedSources,SOURCE_KEY} from '../src/connected-sources.js';
import {GALLERY_PLACE,installGallery,makeSourcePiece,recordUploadInventory,resolvePlacedSources,sourcedRoom} from '../src/source-catalog.js';
import {SourceConversation,requireSourceScope} from '../src/source-conversation.js';
import {SourcesUI} from '../src/sources-ui.js';
import {currentUploadHolder,ensureLiveUploadHolder,requestAudioScores,requestPhotoScores,uploadClient} from '../src/source-session.js';
import {connectedMediaHTML,readHostedPhotoPreview,readHostedModel,sourceVisible} from '../src/source-media.js';
import {ROOMS} from '../src/data.js';
import {scores} from '../src/scores.js';

const holderKey = 'atlas-ai-anonymous-holder';
const holder = 'a'.repeat(64);
const local = {profileId:'same-synthetic-id', age:35};
const signedIn = {...local,signedIn:true,accountId:local.profileId};
const room = {id:'guard-fixture/drive',title:'Drive room',ownerId:local.profileId,visibility:'public',
  blocks:[{id:'authored',type:'text',body:'Authored content',content:scores()}]};
const photo = {id:'10000000-0000-4000-8000-000000000001',placeId:room.id,sourceId:'upload-account-test',
  filename:'Device only private photo.png',contentType:'image/png',state:'published',scores:scores(),
  declarationReceiptId:'fixture-declaration',snapshotReceiptId:'fixture-snapshot',sha256:'b'.repeat(64),
  uploadedAt:'2026-12-09T15:00:00Z'};

function fixture(t) {
  const values = new Map([[holderKey,holder]]), touch = [];
  const storage = {
    getItem(key) { touch.push(['read',key]); return values.get(key) ?? null; },
    setItem(key,value) { touch.push(['write',key]); values.set(key,value); },
    removeItem(key) { touch.push(['delete',key]); values.delete(key); }
  };
  const install = (key,value) => {
    const original = Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{configurable:true,writable:true,value});
    t.after(() => original ? Object.defineProperty(globalThis,key,original) : delete globalThis[key]);
  };
  install('location',{origin:'https://zateslofl.github.io',search:''});
  install('localStorage',storage);
  install('sessionStorage',storage);
  install('fetch',() => assert.fail('An unexpected network request was attempted.'));
  setSourceContext({mode:'local'});
  t.after(() => { clearSourceContext(); setSourceContext({mode:'local'}); });
  return {values,touch,storage};
}

test('Account sources stay unavailable with a warm device registry, a warm upload cache and a matching ID',async t => {
  const {values,touch,storage} = fixture(t);
  const actor = {actorId:local.profileId};
  const drive = await connectedSources.create({placeId:room.id,owner:local.profileId,kind:'drive',label:'Device only private Drive'},actor);
  const plan = await connectedSources.proposeMapping(drive.id,'drive-alcoves',actor);
  await connectedSources.approveMapping(drive.id,plan.id,actor);
  await connectedSources.create({placeId:room.id,owner:local.profileId,kind:'collection-db',label:'Device only gallery'},actor);
  recordUploadInventory([photo],local);
  const warm = sourcedRoom(room,local);
  const oldBlock = warm.blocks.find(block => block.id === photo.sourceId);
  const oldModel = {...oldBlock,type:'model',sourceMedia:{kind:'model'}};
  assert.ok(oldBlock);
  assert.equal(warm.sourcePlacements.length,2);
  assert.equal(warm.sources.length,3);
  const oldFixture = makeSourcePiece(room,local,{kind:'upload',sourceId:photo.sourceId,itemId:photo.id});
  const previous = new Map(values);

  // An explicitly signed-in Lens also fails closed before any consumer installs the page-wide context.
  assert.equal(sourcedRoom(room,signedIn).sourceAvailability.state,'unavailable');
  const account = setSourceContext({mode:'account',accountId:signedIn.accountId});
  assert.equal(setSourceContext({mode:'account',accountId:signedIn.accountId}),account);
  touch.length = 0;

  // Preview and fallback readers may supply a Lens with no account marker.
  for (const lens of [signedIn,local]) {
    const stale = {...warm,kitPieces:[oldFixture],builderFixtures:[{id:oldFixture.id,kind:oldFixture.kind}]};
    const isolated = sourcedRoom(stale,lens);
    assert.deepEqual(isolated.blocks,room.blocks);
    assert.deepEqual(isolated.sources,[]);
    assert.deepEqual(isolated.sourcePlacements,[]);
    assert.deepEqual(isolated.builderFixtures,[]);
    assert.deepEqual(isolated.kitPieces,[]);
    assert.match(isolated.sourceAvailability.message,/unavailable in your signed-in world/);
    assert.deepEqual(resolvePlacedSources(stale,lens,[oldBlock]).blocks,room.blocks);
    assert.equal(sourceVisible(oldBlock,room,lens),false);
    recordUploadInventory([photo],lens);
    assert.throws(() => makeSourcePiece(room,lens,{kind:'upload',sourceId:photo.sourceId,itemId:photo.id}),/unavailable/);
  }
  installGallery();
  const gallery = sourcedRoom(ROOMS[GALLERY_PLACE],signedIn);
  assert.ok(gallery.blocks.length > 0 && gallery.blocks.every(block => block.source.simulated));
  assert.equal(gallery.sourcePlacements.length,gallery.blocks.length);
  assert.equal(connectedMediaHTML(oldBlock,room),'');
  await assert.rejects(readHostedPhotoPreview(oldBlock,room,local),/unavailable/);
  await assert.rejects(readHostedModel(oldModel,room,local),/unavailable/);
  await assert.rejects(uploadClient.list(),/unavailable/);
  await assert.rejects(uploadClient.media(photo.id),/unavailable/);
  await assert.rejects(requestPhotoScores({id:photo.id}),/unavailable/);
  await assert.rejects(requestAudioScores({id:photo.id}),/unavailable/);
  assert.equal(uploadClient.available(),false);
  assert.equal(currentUploadHolder(),null);
  assert.equal(await ensureLiveUploadHolder(),null);
  const ui = new SourcesUI({storage,uploads:{list:()=>assert.fail('The inspector called the upload client.')}});
  ui.context = {room,lens:signedIn,actorId:local.profileId,placeId:room.id};
  assert.equal(ui.uploadAvailable,false);
  await assert.rejects(ui.refreshUploads(),/unavailable/);
  const records = {requireInitiative:()=>assert.fail('An Atlas grant was read for unavailable sources.')};
  await assert.rejects(requireSourceScope(records,signedIn),/unavailable/);
  assert.throws(() => new SourceConversation(records).begin(room,signedIn),/unavailable/);
  assert.deepEqual(touch,[]);
  assert.deepEqual(values,previous);

  clearSourceContext();
  assert.match(sourcedRoom(room,local).sourceAvailability.message,/session closes/);
  assert.equal(currentUploadHolder(),null);
  await assert.rejects(uploadClient.list(),/session closes/);
  assert.deepEqual(touch,[]);

  setSourceContext({mode:'local'});
  assert.equal(currentUploadHolder(),holder);
  assert.equal(connectedSources.list(room.id,actor).length,2);
  const calls = [];
  globalThis.fetch = async url => {
    calls.push(new URL(url).pathname.split('/').at(-1));
    return Response.json({items:[photo]});
  };
  assert.ok(!sourcedRoom(room,local).blocks.some(block => block.id === photo.sourceId),'A retired inventory is never reused.');
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls,['list']);
  assert.ok(sourcedRoom(room,local).blocks.some(block => block.id === photo.sourceId));
  assert.equal(values.get(SOURCE_KEY),previous.get(SOURCE_KEY));
});

test('Late anonymous requests and source changes cannot finish across account entry and local re-entry',async t => {
  const {values,touch} = fixture(t);
  const responses = [];
  globalThis.fetch = (url,{signal}) => new Promise(resolve => responses.push({url,signal,resolve}));
  const lateList = uploadClient.list();
  const lateMedia = uploadClient.media(photo.id);
  await new Promise(resolve => setImmediate(resolve));
  values.delete(holderKey);
  const lateHolder = ensureLiveUploadHolder();
  let finishChange;
  const waiting = Promise.withResolvers();
  const lateChange = connectedSources.transaction(async () => {
    await new Promise(resolve => { finishChange=resolve; waiting.resolve(); });
  });
  await waiting.promise;
  assert.equal(responses.length,3);
  const localSignal = sourceContext().signal;
  setSourceContext({mode:'account',accountId:signedIn.accountId});
  clearSourceContext();
  setSourceContext({mode:'local'});
  assert.ok(localSignal.aborted && responses.every(response => response.signal.aborted));
  touch.length = 0;
  responses[0].resolve(Response.json({items:[photo]}));
  responses[1].resolve(new Response('fixture media',{headers:{'content-type':'image/png'}}));
  responses[2].resolve(Response.json({holder}));
  finishChange();
  await Promise.all([lateList,lateMedia,lateHolder,lateChange].map(pending => assert.rejects(pending,{name:'AbortError'})));
  assert.deepEqual(touch,[]);
  assert.equal(values.has(holderKey),false);
});
