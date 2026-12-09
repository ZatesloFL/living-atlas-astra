import test from 'node:test';
import assert from 'node:assert/strict';
import {makeProfile} from '../src/profiles.js';
import {scores} from '../src/scores.js';
import {recordUploadInventory,sourcedRoom} from '../src/source-catalog.js';

test('legacy copies of a placed model project only the latest pose, including after deletion',()=>{
  const owner=makeProfile('Synthetic model owner');
  const item={id:crypto.randomUUID(),placeId:'legacy-model-home',sourceId:'private-room-model',
    filename:'room.glb',contentType:'model/gltf-binary',state:'published',scores:scores(),
    snapshotReceiptId:'stand-in-snapshot',declarationReceiptId:'stand-in-declaration',
    sha256:'a'.repeat(64),uploadedAt:'2026-12-09T00:00:00Z'};
  const ref={placeId:item.placeId,thingId:item.sourceId};
  const room={id:item.placeId,ownerId:owner.id,visibility:'private',layout:{},
    kitPieces:[{id:'original',kind:'hosted-model',ref},{id:'moved',kind:'hosted-model',ref}],
    blocks:[{id:'original',type:'model'},{id:'moved',type:'model'}],
    builderFixtures:[{id:'original',block:'original',kind:'hosted-model',position:[0,0],scale:1},
      {id:'moved',block:'moved',kind:'hosted-model',position:[7,-4],scale:.75}]};
  recordUploadInventory([item],owner);
  const projected=sourcedRoom(room,owner);
  assert.deepEqual(projected.builderFixtures,[{...room.builderFixtures[1],block:item.sourceId}]);
  assert.deepEqual(projected.blocks.map(block=>[block.id,block.state]),[[item.sourceId,'ready']]);
  assert.equal(room.builderFixtures.length,2);

  recordUploadInventory([{...item,state:'deleted'}],owner);
  const deleted=sourcedRoom(room,owner);
  assert.deepEqual(deleted.builderFixtures,projected.builderFixtures);
  assert.deepEqual(deleted.blocks.map(block=>[block.id,block.state]),[[item.sourceId,'deleted']]);
});
