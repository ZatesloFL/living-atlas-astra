import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {UploadClient, directUploadType} from '../src/upload-client.js';
import {measureModel, readModelDocument} from '../src/model-intake.js';

const endpoint = 'https://example.test/functions/v1/atlas-sources';
const holder = 'a'.repeat(64);
const file = (text, name, type) => new File([text], name, {type});

test('the default transport keeps the browser receiver for hosted source requests', async t => {
  const actions = [];
  t.mock.method(globalThis, 'fetch', async function (url) {
    if (this !== globalThis) throw new TypeError('Illegal invocation');
    const action = url.slice(endpoint.length + 1);
    actions.push(action);
    return action === 'media'
      ? new Response('original', {headers:{'Content-Type':'image/jpeg'}})
      : Response.json({usage:{allotmentBytes:1e9,usedBytes:0,reservedBytes:0}});
  });
  const client = new UploadClient({
    endpoint,
    getHolder: () => holder,
    preview: async () => new Blob(['preview'], {type:'image/jpeg'}),
  });

  assert.equal((await client.list()).usage.allotmentBytes, 1e9);
  await client.upload({placeId:'home/dev/drive', file:file('original','north.jpg','image/jpeg')});
  assert.equal(await (await client.media('photo', 'original')).text(), 'original');
  assert.equal((await client.remove('photo')).usage.usedBytes, 0);
  assert.deepEqual(actions, ['list', 'upload', 'media', 'delete']);
});

test('upload client rejects video before getting a holder or making a request', async () => {
  const client = new UploadClient({
    endpoint,
    getHolder: () => assert.fail('Credential fetched for video'),
    fetch: () => assert.fail('Upload called for video'),
  });
  assert.equal(directUploadType(file('video', 'spoofed.txt', 'video/mp4')), null);
  await assert.rejects(client.upload({placeId:'my-place', file:file('video', 'test.mp4', '')}), /video by link/);
  assert.equal(directUploadType(file('audio', 'music.m4a', 'audio/x-m4a')), 'audio/mp4');
});

test('model intake sends prepared GLB bytes deterministically and preserves the original filename and server measurement', async () => {
  const binary = await readFile(new URL('./fixtures/atlas-model-study.glb', import.meta.url));
  const {json,binary:data} = readModelDocument(binary,'model/gltf-binary');
  json.buffers[0].uri = 'data:application/octet-stream;base64,' + Buffer.from(data.subarray(0,json.buffers[0].byteLength)).toString('base64');
  const model = file(JSON.stringify(json,null,2),'my-study.gltf','application/json');
  const sent = [];
  let mismatch = false;
  const client = new UploadClient({endpoint,getHolder:()=>holder,preview:()=>assert.fail('Model used image preview'),fetch:async (url,request)=>{
    assert.equal(url,endpoint+'/upload');
    const contentType = request.headers['Content-Type'];
    assert.equal(contentType,'model/gltf-binary');
    const spec = JSON.parse(decodeURIComponent(request.headers['X-Atlas-Upload']));
    assert.deepEqual(spec,{id:'model-retry',placeId:'home/dev/drive',filename:model.name,originalBytes:request.body.size,previewBytes:0});
    const body = Buffer.from(await request.body.arrayBuffer());
    const sha256 = createHash('sha256').update(body).digest('hex');
    sent.push(sha256);
    return Response.json({item:{...spec,contentType,sha256:mismatch?'f'.repeat(64):sha256,modelMeasurements:measureModel(body,contentType)}});
  }});
  const input = {placeId:'home/dev/drive',id:'model-retry',file:model};
  const first = await client.upload(input);
  const second = await client.upload(input);
  assert.deepEqual(first,second);
  assert.equal(first.item.sha256,sent[0]);
  assert.equal(first.item.modelMeasurements.fileBytes,first.item.originalBytes);
  assert.equal(first.modelPreparation.sha256,first.item.sha256);
  assert.equal(first.modelPreparation.before.fileBytes,model.size);
  assert.equal(first.modelPreparation.before.triangleCount,first.item.modelMeasurements.triangleCount);
  assert.match(first.modelPreparation.changes.join(' '),/GLB/);
  mismatch = true;
  const unmatched = await client.upload(input);
  assert.equal(unmatched.item.sha256,'f'.repeat(64));
  assert.equal(unmatched.modelPreparation,undefined,'Device preparation must only attach to the accepted Storage hash');
  mismatch = false;
  const largeInput = new File([model,' '.repeat(16*1024*1024)],model.name,{type:model.type});
  const packedLarge = await client.upload({...input,file:largeInput});
  assert(packedLarge.modelPreparation.before.fileBytes > 16*1024*1024);
  assert(packedLarge.item.originalBytes < 16*1024*1024);
  assert.equal(directUploadType(file('video','misnamed.glb','video/mp4')),null);
});

test('a model that cannot be prepared is rejected before requesting a holder or writing bytes', async () => {
  const client = new UploadClient({endpoint,getHolder:()=>assert.fail('Holder requested for rejected model'),
    fetch:()=>assert.fail('Rejected model reached Storage')});
  const asset = {asset:{version:'2.0'},extensionsUsed:['KHR_draco_mesh_compression']};
  await assert.rejects(client.upload({placeId:'home/dev/drive',file:file(JSON.stringify(asset),'compressed.gltf','')}), error=>{
    assert.equal(error.code,'MODEL_PREPARATION_FAILED');
    assert.match(error.message,/Draco|compression/i);
    return true;
  });
});

test('photo request carries byte-accurate metadata, original and sized preview under one retry ID', async () => {
  const calls = [];
  const client = new UploadClient({
    endpoint,
    getHolder: () => holder,
    preview: async () => new Blob(['preview'], {type:'image/jpeg'}),
    fetch: async (url, request) => {
      calls.push([url, request]);
      return Response.json({item:{id:'photo'},usage:{allotmentBytes:1e9,usedBytes:15,reservedBytes:0}});
    },
  });
  const input = {placeId:'home/dev/drive', id:'retry-id', file:file('original','north.jpg','image/jpeg')};
  await client.upload(input);
  await client.upload(input);
  for (const [url, request] of calls) {
    assert.equal(url, endpoint + '/upload');
    assert.equal(request.headers.Authorization, 'Bearer ' + holder);
    assert.equal(request.headers['Content-Type'], 'image/jpeg');
    assert.deepEqual(JSON.parse(decodeURIComponent(request.headers['X-Atlas-Upload'])), {
      id:'retry-id', placeId:'home/dev/drive', filename:'north.jpg', originalBytes:8, previewBytes:7,
    });
    assert.equal(await request.body.text(), 'originalpreview');
  }
});

test('unavailable storage skips the transport and an allotment rejection states the reason', async () => {
  const unavailable = new UploadClient({
    endpoint, getHolder:() => assert.fail('Holder requested off origin'),
    enabled:()=>false, fetch:()=>assert.fail('Transport called off origin'),
  });
  assert.equal(unavailable.available(),false);
  await assert.rejects(unavailable.list(),/unavailable in this session/);

  const client = new UploadClient({
    endpoint,
    getHolder:() => holder,
    fetch:async () => Response.json({code:'ALLOTMENT_EXCEEDED'},{status:409}),
  });
  await assert.rejects(client.upload({placeId:'my-place',file:file('note','note.txt','text/plain')}), {
    code:'ALLOTMENT_EXCEEDED', message:'This file and its preview would exceed your upload allotment.',
  });
});
