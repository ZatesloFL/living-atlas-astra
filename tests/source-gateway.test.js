import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { MODEL_GLB, MODEL_GLTF, measureModel, readModelDocument } from '../src/model-intake.js';
import { createHandler, ORIGIN, sha256 } from '../supabase/functions/atlas-sources/handler.js';
import { Storage } from '../supabase/functions/atlas-sources/storage.js';

const ownerToken = 'a'.repeat(64), strangerToken = 'b'.repeat(64);
const id = '11111111-1111-4111-8111-111111111111';
const proposalReceiptId = '22222222-2222-4222-8222-222222222222';
const unrelatedReceiptId = '33333333-3333-4333-8333-333333333333';
const transcriptionReceiptId = '44444444-4444-4444-8444-444444444444';
const endpoint = 'https://atlas.invalid/functions/v1/atlas-sources';
const jpeg = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/2wBDAQMDAwQDBAgEBAgQCwkLEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBD/wAARCAAGAAYDAREAAhEBAxEB/8QAFAABAAAAAAAAAAAAAAAAAAAAB//EABQQAQAAAAAAAAAAAAAAAAAAAAD/xAAVAQEBAAAAAAAAAAAAAAAAAAAGCP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/ABo7So//2Q==', 'base64');
const scores = Object.fromEntries(['violence', 'sexual', 'language', 'disturbing', 'viewpoint', 'sensory']
  .map(key => [key, { amount: key === 'sensory' ? 1 : 0, graphicness: 0 }]));
const encoded = text => new TextEncoder().encode(text);

function silentWave() {
  const audio = Buffer.alloc(46);
  audio.write('RIFF');
  audio.writeUInt32LE(38, 4);
  audio.write('WAVEfmt ', 8);
  audio.writeUInt32LE(16, 16);
  audio.writeUInt16LE(1, 20);
  audio.writeUInt16LE(1, 22);
  audio.writeUInt32LE(8000, 24);
  audio.writeUInt32LE(16000, 28);
  audio.writeUInt16LE(2, 32);
  audio.writeUInt16LE(16, 34);
  audio.write('data', 36);
  audio.writeUInt32LE(2, 40);
  return audio;
}

function databaseError(message, code = 'P0001') {
  return Object.assign(new Error(message), { code });
}

async function fixture({ allotmentBytes = 1000000000 } = {}) {
  const holders = new Map([
    [await sha256(encoded(ownerToken)), 'owner'], [await sha256(encoded(strangerToken)), 'stranger'],
  ]);
  const rows = new Map(), blobs = new Map(), assessments = new Map(), egress = [];
  const counters = { writes: 0, reservations: 0, reads: 0 };
  const settings = { failPreview: false };
  const find = (owner, id) => {
    const row = rows.get(id);
    return row?.owner_id === owner ? row : null;
  };
  const known = (owner, id) => {
    const row = find(owner, id);
    if (!row) throw databaseError('UPLOAD_NOT_FOUND', 'P0002');
    return row;
  };
  const ownerRows = owner => [...rows.values()].filter(row => row.owner_id === owner);
  const usage = owner => {
    const result = { allotmentBytes, usedBytes: 0, reservedBytes: 0 };
    for (const row of ownerRows(owner)) {
      if (row.state === 'reserved') result.reservedBytes += row.original_bytes + row.preview_bytes;
      else if (row.state !== 'deleted') result.usedBytes += row.original_bytes + row.preview_bytes;
    }
    return result;
  };
  const store = {
    authorize: hash => holders.get(hash), lockUpload: (id, run) => run(),
    list: ownerRows, find, usage,
    metrics: owner => ({ ...usage(owner), served: egress.filter(row => row.owner === owner).map(({ owner, ...row }) => row) }),
    reserve(owner, data) {
      counters.reservations++;
      const existing = rows.get(data.id);
      if (existing) {
        if (existing.owner_id !== owner || existing.content_sha256 !== data.contentSha256 ||
            existing.preview_sha256 !== data.previewSha256) throw databaseError('UPLOAD_CONFLICT');
        return existing;
      }
      const account = usage(owner), total = data.originalBytes + data.previewBytes;
      if (account.usedBytes + account.reservedBytes + total > account.allotmentBytes) throw databaseError('ALLOTMENT_EXCEEDED');
      const row = {
        id: data.id, owner_id: owner, place_id: data.placeId, source_id: data.sourceId, filename: data.filename,
        content_type: data.contentType, content_sha256: data.contentSha256, preview_sha256: data.previewSha256,
        original_bytes: data.originalBytes, preview_bytes: data.previewBytes, state: 'reserved',
        model_measurements: data.modelMeasurements,
      };
      rows.set(row.id, row);
      return row;
    },
    finishUpload(owner, id) {
      return Object.assign(known(owner, id), { state: 'uploaded', snapshot_receipt_id: 'receipt-upload', uploaded_at: '2026-11-24' });
    },
    photoProvenance(owner, id, receipt) {
      const row = known(owner, id);
      const assessment = assessments.get(receipt);
      if (assessment?.accepted && assessment.owner === owner && assessment.id === id &&
          assessment.hash === row.content_sha256) return assessment.provenance;
      return null;
    },
    audioProvenance(owner, id, receipt) {
      const row = known(owner, id);
      const assessment = assessments.get(receipt);
      if (assessment?.accepted && assessment.transcriptionAccepted && assessment.owner === owner &&
          assessment.id === id && assessment.hash === row.content_sha256) return assessment.provenance;
      return null;
    },
    publish(owner, id, scores, provenance) {
      const row = known(owner, id);
      if (row.state !== 'uploaded' && row.state !== 'published') throw databaseError('UPLOAD_STATE_CONFLICT');
      if (row.state === 'published') {
        if (!isDeepStrictEqual(row.scores, scores) || !isDeepStrictEqual(row.proposal_provenance ?? null, provenance)) {
          throw databaseError('UPLOAD_CONFLICT');
        }
        return row;
      }
      return Object.assign(row, {
        state: 'published', scores, proposal_provenance: provenance, declaration_receipt_id: 'receipt-declare',
      });
    },
    beginDelete(owner, id) {
      const row = known(owner, id);
      if (row.state !== 'deleted') row.state = 'deleting';
      return row;
    },
    finishDelete(owner, id) {
      return Object.assign(known(owner, id), { state: 'deleted', delete_receipt_id: 'receipt-delete' });
    },
    recordEgress(owner, id, variant, servedBytes) {
      const row = known(owner, id);
      const existing = egress.find(item => item.sourceId === row.source_id);
      if (existing) existing.servedBytes += servedBytes;
      else egress.push({ owner, placeId: row.place_id, sourceId: row.source_id, servedBytes });
    },
  };
  const storage = {
    put(path, bytes) {
      counters.writes++;
      if (settings.failPreview && path.endsWith('/preview')) throw new Error('Interrupted transfer');
      if (blobs.has(path)) return false;
      blobs.set(path, Uint8Array.from(bytes));
      return true;
    },
    read(path) {
      counters.reads++;
      return blobs.get(path) ?? null;
    },
    remove(paths) {
      for (const path of paths) blobs.delete(path);
    },
  };
  return { handler: createHandler({ store, storage }), counters, settings, rows, blobs, assessments };
}

const authHeaders = (token = ownerToken, origin = ORIGIN) => ({ Origin: origin, Authorization: 'Bearer ' + token });
const call = (handle, path, body, token) => handle(new Request(endpoint + path, {
  method: 'POST', body: JSON.stringify(body), headers: { ...authHeaders(token), 'Content-Type': 'application/json' },
}));
const put = (handle, original, type, preview = new Uint8Array(), changes = {}, headers = {}) => handle(new Request(endpoint + '/upload', {
  method: 'POST', body: new Blob([original, preview]),
  headers: {
    ...authHeaders(),
    'Content-Type': type,
    'X-Atlas-Upload': encodeURIComponent(JSON.stringify({
      id, placeId: 'home/local/drive', filename: 'Example · uploaded copy', originalBytes: original.length,
      previewBytes: preview.length, ...changes,
    })),
    ...headers,
  },
}));

test('stages, confirms, meters and deletes the same private immutable upload', async () => {
  const { handler, counters, blobs } = await fixture();
  const original = encoded('Synthetic archive note');
  const staged = await (await put(handler, original, 'text/plain')).json();
  assert.equal(staged.item.state, 'uploaded');
  assert.equal(staged.item.sha256, await sha256(original));
  assert.equal(staged.item.snapshotReceiptId, 'receipt-upload');
  assert.equal(staged.usage.usedBytes, original.length);
  assert.equal((await call(handler, '/publish', { id, scores: {} })).status, 400);

  const declared = await (await call(handler, '/publish', { id, scores })).json();
  assert.equal(declared.item.state, 'published');
  assert.equal(declared.item.declarationReceiptId, 'receipt-declare');
  assert.deepEqual(declared.item.scores, scores);
  await put(handler, original, 'text/plain');
  assert.equal(counters.writes, 1);

  const media = await call(handler, '/media', { id, variant: 'original' });
  assert.equal(media.headers.get('content-type'), 'text/plain');
  assert.equal(media.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(new Uint8Array(await media.arrayBuffer()), original);
  const listing = await (await call(handler, '/list', {})).json();
  assert.deepEqual(listing.metrics.served, [{ placeId: 'home/local/drive', sourceId: 'upload-' + id, servedBytes: original.length }]);
  assert.equal((await call(handler, '/media', { id, variant: 'preview' })).status, 404);
  const other = await (await call(handler, '/list', {}, strangerToken)).json();
  assert.deepEqual(other.items, []);
  assert.deepEqual(other.metrics.served, []);
  for (const [route, body] of [['/media', { id, variant: 'original' }], ['/publish', { id, scores }], ['/delete', { id }]]) {
    assert.equal((await call(handler, route, body, strangerToken)).status, 404);
  }
  const deleted = await (await call(handler, '/delete', { id })).json();
  assert.equal(deleted.item.state, 'deleted');
  assert.equal(deleted.item.deleteReceiptId, 'receipt-delete');
  assert.equal(deleted.usage.usedBytes, 0);
  assert.equal(blobs.size, 0);
  assert.equal((await call(handler, '/media', { id, variant: 'original' })).status, 404);
});

const model = await readFile(new URL('./fixtures/atlas-model-study.glb',import.meta.url));

test('accepts a GLB and self-contained glTF with the same private snapshot, measurement, and declaration path', async () => {
  const {json:document,binary}=readModelDocument(model,MODEL_GLB);
  document.buffers[0].uri='data:application/octet-stream;base64,'+Buffer.from(binary).toString('base64');
  for (const [type,original] of [[MODEL_GLB,model],[MODEL_GLTF,encoded(JSON.stringify(document))]]) {
    const {handler,counters}=await fixture();
    const response=await put(handler,original,type);
    assert.equal(response.status,200);
    const staged=await response.json();
    assert.equal(staged.item.state,'uploaded');
    assert.equal(staged.item.sha256,await sha256(original));
    assert.equal(staged.item.snapshotReceiptId,'receipt-upload');
    assert.deepEqual(staged.item.modelMeasurements,{
      fileBytes:original.length,triangleCount:24,meshCount:2,meshInstances:2,meshNodeCount:2,materialCount:2,
      editableMaterials:[{id:'0',name:'Base enamel',color:'#598b93'}],
      textureCount:1,textures:[{width:64,height:64,bytes:191,mimeType:'image/png'}],
    });
    assert.deepEqual(staged.usage,{allotmentBytes:1000000000,usedBytes:original.length,reservedBytes:0});
    assert.equal((await call(handler,'/publish',{id,scores,proposalReceiptId})).status,400);
    const declared=await (await call(handler,'/publish',{id,scores})).json();
    assert.equal(declared.item.declarationReceiptId,'receipt-declare');
    assert.equal(declared.item.proposalProvenance,null);
    assert.deepEqual(declared.item.modelMeasurements,staged.item.modelMeasurements);
    assert.equal((await call(handler,'/media',{id,variant:'original'},strangerToken)).status,404);
    const media=await call(handler,'/media',{id,variant:'original'});
    assert.equal(media.headers.get('content-type'),type);
    assert.deepEqual(Buffer.from(await media.arrayBuffer()),Buffer.from(original));
    assert.equal((await call(handler,'/media',{id,variant:'preview'})).status,404);
    assert.equal((await call(handler,'/delete',{id}).then(result=>result.json())).usage.usedBytes,0);
    assert.equal(counters.writes,1);
  }
});

test('rejects ambiguous and unsupported model bytes before making a reservation or contacting Storage', async () => {
  const {handler,counters}=await fixture();
  const {json:document}=readModelDocument(model,MODEL_GLB);
  document.buffers[0].uri='textures/mesh.bin';
  const external=await put(handler,encoded(JSON.stringify(document)),MODEL_GLTF);
  assert.equal(external.status,415);
  assert.deepEqual(await external.json(),{code:'MODEL_EXTERNAL_RESOURCES'});
  document.extensionsRequired=['KHR_draco_mesh_compression'];
  const unsupported=await put(handler,encoded(JSON.stringify(document)),MODEL_GLTF);
  assert.equal(unsupported.status,415);
  assert.deepEqual(await unsupported.json(),{code:'MODEL_UNSUPPORTED_EXTENSION'});
  const truncated=await put(handler,model.subarray(0,model.length-4),MODEL_GLB);
  assert.equal(truncated.status,415);
  assert.deepEqual(await truncated.json(),{code:'BAD_MODEL'});
  assert.equal((await put(handler,model,MODEL_GLB,jpeg)).status,415);
  assert.deepEqual(counters,{writes:0,reservations:0,reads:0});
});

test('triangle counts include GPU instance draws while parts name actual mesh nodes', () => {
  const {json:document,binary}=readModelDocument(model,MODEL_GLB);
  document.buffers[0].uri='data:application/octet-stream;base64,'+Buffer.from(binary).toString('base64');
  document.extensionsUsed=['EXT_mesh_gpu_instancing'];
  const node=document.nodes[document.scenes[document.scene??0].nodes[0]];
  const primitive=document.meshes[node.mesh].primitives[0];
  const position=primitive.attributes.POSITION;
  node.extensions={EXT_mesh_gpu_instancing:{attributes:{TRANSLATION:position}}};
  const copies=document.accessors[position].count;
  const triangles=document.accessors[primitive.indices].count/3;
  const measured=measureModel(encoded(JSON.stringify(document)),MODEL_GLTF);
  assert.equal(measured.meshNodeCount,2);
  assert.equal(measured.meshInstances,copies+1);
  assert.equal(measured.triangleCount,24+(copies-1)*triangles);
});

test('keeps partial image bytes reserved and resumes immutable variants on retry', async () => {
  const tiny = await fixture({ allotmentBytes: 2 * jpeg.length - 1 });
  const over = await put(tiny.handler, jpeg, 'image/jpeg', jpeg);
  assert.equal((await over.json()).code, 'ALLOTMENT_EXCEEDED');
  assert.equal(tiny.counters.writes, 0);

  const { handler, counters, settings, blobs } = await fixture();
  settings.failPreview = true;
  assert.equal((await put(handler, jpeg, 'image/jpeg', jpeg)).status, 503);
  const pending = await (await call(handler, '/list', {})).json();
  assert.equal(pending.items[0].state, 'reserved');
  assert.equal(pending.usage.reservedBytes, 2 * jpeg.length);
  assert.equal(blobs.size, 1);
  settings.failPreview = false;
  const retried = await (await put(handler, jpeg, 'image/jpeg', jpeg)).json();
  assert.equal(retried.item.state, 'uploaded');
  assert.equal(retried.usage.usedBytes, 2 * jpeg.length);
  assert.equal(retried.usage.reservedBytes, 0);
  assert.equal(counters.reads, 1);

  const preview = await call(handler, '/media', { id, variant: 'preview' });
  assert.equal(preview.headers.get('content-type'), 'image/jpeg');
  assert.equal((await preview.arrayBuffer()).byteLength, jpeg.length);
  const listing = await (await call(handler, '/list', {})).json();
  assert.equal(listing.metrics.served[0].servedBytes, jpeg.length);
});

test('publishes a staged photo only with trusted provenance from its own accepted assessment', async () => {
  const { handler, rows, assessments } = await fixture();
  await put(handler, jpeg, 'image/jpeg', jpeg);
  const publish = request => call(handler, '/publish', { id, scores, ...request });
  assert.equal((await (await publish()).json()).code, 'PHOTO_ASSESSMENT_REQUIRED');
  assert.equal((await (await publish({ proposalReceiptId: 'invalid' })).json()).code, 'BAD_REQUEST');
  assert.equal((await (await publish({ proposalReceiptId, basis: 'photo' })).json()).code, 'BAD_REQUEST');

  const provenance = {
    provider: 'trusted-provider', model: 'trusted-model', receiptId: proposalReceiptId, basis: 'image', route: 'background',
  };
  const accepted = { owner: 'owner', id, hash: await sha256(jpeg), accepted: true, provenance };
  for (const change of [{ owner: 'stranger' }, { id: unrelatedReceiptId }, { hash: 'a'.repeat(64) }, { accepted: false }]) {
    assessments.set(proposalReceiptId, { ...accepted, ...change });
    assert.equal((await (await publish({ proposalReceiptId })).json()).code, 'PHOTO_ASSESSMENT_MISMATCH');
    assert.equal(rows.get(id).state, 'uploaded');
  }

  assessments.set(proposalReceiptId, accepted);
  const declared = await (await publish({ proposalReceiptId })).json();
  assert.equal(declared.item.state, 'published');
  assert.deepEqual(declared.item.scores, scores);
  assert.deepEqual(declared.item.proposalProvenance, provenance);
  assert.deepEqual((await (await publish()).json()).item, declared.item);
  assert.deepEqual((await (await publish({ proposalReceiptId })).json()).item, declared.item);
  assert.equal((await (await publish({ proposalReceiptId: unrelatedReceiptId })).json()).code, 'UPLOAD_CONFLICT');
  assert.equal((await (await publish({
    scores: { ...scores, sensory: { amount: 3, graphicness: 3 } }, proposalReceiptId,
  })).json()).code, 'UPLOAD_CONFLICT');
});

test('does not require or synthesize provenance when replaying a legacy photo declaration', async () => {
  const { handler, rows } = await fixture();
  await put(handler, jpeg, 'image/jpeg', jpeg);
  Object.assign(rows.get(id), { state: 'published', scores, declaration_receipt_id: 'legacy-receipt' });
  const retry = await call(handler, '/publish', { id, scores });
  assert.equal(retry.status, 200);
  const { item } = await retry.json();
  assert.equal(item.declarationReceiptId, 'legacy-receipt');
  assert.equal(item.proposalProvenance, null);
  const changed = await call(handler, '/publish', { id, scores, proposalReceiptId });
  assert.equal((await changed.json()).code, 'UPLOAD_CONFLICT');
});

test('publishes staged audio only with server-derived provenance for both accepted steps', async () => {
  const { handler, rows, assessments } = await fixture();
  const audio = silentWave();
  const staged = await put(handler, audio, 'audio/wav');
  assert.equal((await staged.json()).item.state, 'uploaded');

  const provenance = {
    provider: 'anthropic', model: 'anthropic/claude-haiku-5-5', receiptId: proposalReceiptId,
    basis: 'audio-transcript', route: 'background', transcriptionReceiptId,
    transcriptionProvider: 'openai', transcriptionModel: 'openai/transcription-fixture',
    transcriptionRoute: 'audio_transcription',
  };
  const publish = (fields, token) => call(handler, '/publish', { id, scores, ...fields }, token);
  for (const [fields, token, expectedStatus, expectedCode] of [
    [{}, undefined, 409, 'AUDIO_ASSESSMENT_REQUIRED'],
    [{ proposalReceiptId: 'invalid' }, undefined, 400, 'BAD_REQUEST'],
    [{ proposalReceiptId, proposalProvenance: provenance }, undefined, 400, 'BAD_REQUEST'],
    [{ proposalReceiptId: transcriptionReceiptId }, undefined, 409, 'AUDIO_ASSESSMENT_MISMATCH'],
    [{ proposalReceiptId }, strangerToken, 404, 'UPLOAD_NOT_FOUND'],
  ]) {
    const response = await publish(fields, token);
    assert.equal(response.status, expectedStatus);
    assert.equal((await response.json()).code, expectedCode);
    assert.equal(rows.get(id).state, 'uploaded');
  }

  const verified = { owner: 'owner', id, hash: await sha256(audio), accepted: true, transcriptionAccepted: true, provenance };
  for (const invalid of [
    { owner: 'stranger' }, { id: unrelatedReceiptId }, { hash: 'a'.repeat(64) },
    { transcriptionAccepted: false }, { accepted: false },
  ]) {
    assessments.set(proposalReceiptId, { ...verified, ...invalid });
    const response = await publish({ proposalReceiptId });
    assert.equal(response.status, 409);
    assert.equal((await response.json()).code, 'AUDIO_ASSESSMENT_MISMATCH');
    assert.equal(rows.get(id).state, 'uploaded');
  }

  assessments.set(proposalReceiptId, verified);
  const edited = { ...scores, viewpoint: { amount: 2, graphicness: 1 } };
  const declared = await publish({ proposalReceiptId, scores: edited });
  assert.equal(declared.status, 200);
  const { item } = await declared.json();
  assert.equal(item.state, 'published');
  assert.deepEqual(item.scores, edited);
  assert.deepEqual(item.proposalProvenance, provenance);
  assert.deepEqual((await (await publish({ proposalReceiptId, scores: edited })).json()).item, item);
  const conflict = await publish({ proposalReceiptId: transcriptionReceiptId, scores: edited });
  assert.equal((await conflict.json()).code, 'UPLOAD_CONFLICT');
});

test('preserves legacy audio declarations, reads and retries without adding provenance', async () => {
  const { handler, rows } = await fixture();
  const audio = silentWave();
  await put(handler, audio, 'audio/wav');

  Object.assign(rows.get(id), { state: 'published', scores, declaration_receipt_id: 'legacy-audio-receipt' });
  const retry = await call(handler, '/publish', { id, scores });
  assert.equal(retry.status, 200);
  const { item } = await retry.json();
  assert.equal(item.declarationReceiptId, 'legacy-audio-receipt');
  assert.equal(item.proposalProvenance, null);
  const conflict = await call(handler, '/publish', { id, scores, proposalReceiptId });
  assert.equal((await conflict.json()).code, 'UPLOAD_CONFLICT');
  const media = await call(handler, '/media', { id, variant: 'original' });
  assert.deepEqual(Buffer.from(await media.arrayBuffer()), audio);
});

test('rejects video and disguised video before reservation, including a video track in an audio container', async () => {
  const { handler, counters } = await fixture();
  const box = (name, ...payload) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(8 + payload.reduce((n, item) => n + item.length, 0));
    head.write(name, 4, 'ascii');
    return Buffer.concat([head, ...payload]);
  };
  const track = handler => box('trak', box('mdia', box('hdlr', Buffer.alloc(8), Buffer.from(handler))));
  const movie = (...tracks) => Buffer.concat([box('ftyp', Buffer.alloc(8)), box('moov', ...tracks), box('mdat', Buffer.from([1]))]);
  const disguised = movie(track('soun'), track('vide'));
  assert.equal((await (await put(handler, disguised, 'video/mp4')).json()).code, 'VIDEO_REFERENCE_REQUIRED');
  assert.equal((await (await put(handler, disguised, 'audio/mp4')).json()).code, 'BAD_MEDIA');
  assert.equal((await (await put(handler, disguised, 'text/plain')).json()).code, 'BAD_MEDIA');
  assert.equal(counters.reservations, 0);
  const audio = await put(handler, movie(track('soun')), 'audio/x-m4a');
  assert.equal((await audio.json()).item.contentType, 'audio/mp4');
});

test('authorizes before handling uploads and keeps malformed byte counts out of Storage', async () => {
  const { handler, counters } = await fixture();
  const original = encoded('note');
  assert.equal((await put(handler, original, 'text/plain', undefined, {}, { Origin: 'https://unrelated.invalid' })).status, 403);
  assert.equal((await put(handler, original, 'text/plain', undefined, {}, { Authorization: 'Bearer ' + 'e'.repeat(64) })).status, 401);
  assert.equal((await put(handler, original, 'text/plain', undefined, { originalBytes: 2 })).status, 413);
  assert.equal((await put(handler, original, 'text/plain', undefined, { originalBytes: 12 })).status, 400);
  assert.equal(counters.reservations, 0);
  const preflight = await handler(new Request(endpoint + '/upload', {
    method: 'OPTIONS', headers: {
      Origin: ORIGIN, 'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'authorization,content-type,x-atlas-upload',
    },
  }));
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), ORIGIN);
});

test('Storage transport uses authenticated object fetch, immutable PUT, and exact deletion keys', async () => {
  const calls = [];
  const storage = new Storage({ url: 'https://project.invalid', role: 'synthetic-fixture-role', fetcher: async (url, options) => {
    calls.push({ url, options });
    if (options.method === 'POST') return new Response(JSON.stringify({ Key: 'fixture' }), { status: 200 });
    if (options.method === 'DELETE') return new Response('[]', { status: 200 });
    return new Response('note');
  } });
  const path = id + '/original';
  assert.equal(await storage.put(path, encoded('note'), 'text/plain'), true);
  assert.deepEqual(await storage.read(path, 4), encoded('note'));
  await storage.remove([path]);
  assert.equal(calls[0].options.headers['x-upsert'], 'false');
  assert.match(calls[1].url, /\/object\/authenticated\/atlas-user-uploads\//);
  assert.deepEqual(JSON.parse(calls[2].options.body), { prefixes: [path] });
});
