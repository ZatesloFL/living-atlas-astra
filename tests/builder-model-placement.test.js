import test from 'node:test';
import assert from 'node:assert/strict';
import {fitModelPlacement,hostedModelPlacement,modelPlacementBounds} from '../src/builder-model-placement.js';
import {makeBuilderPiece} from '../src/builder-pieces.js';

const home={slot:[0,0],scale:3.2,facing:0,approach:[0,7.5]};
const outdoor={minX:-13,maxX:13,minZ:-20,maxZ:12};
const room={min:[-4.975,0,-4.24],max:[4.975,5.73,4.24]};

test('a full-size imported room keeps authored metres and fits at the nearest open grid point',()=>{
  const options={bounds:room,layout:home,ground:outdoor,origin:[0,7.5],
    obstacles:[{minX:-8.2,maxX:8.2,minZ:-8.2,maxZ:5.5}]};
  const position=fitModelPlacement(options);
  assert.deepEqual(position,[0,0,-4]);
  const [x,y,z]=position;
  const placed=hostedModelPlacement(home,{position:[x,z],elevation:y});
  const volume=modelPlacementBounds(room,placed);
  assert.equal(placed.scale,1);
  assert.equal(volume.maxY,5.73);
  assert.ok(Math.abs(volume.maxX-volume.minX-9.95)<1e-9);
  assert.ok(Math.abs(volume.maxZ-volume.minZ-8.48)<1e-9);
});

test('blocked requested positions find open ground, while confirmed positions never shift',()=>{
  const options={bounds:{min:[-1,0,-1],max:[1,1,1]},layout:{slot:[0,0]},ground:outdoor,requested:[0,0,0],
    obstacles:[{minX:-2,maxX:2,minZ:-2,maxZ:2}]};
  assert.deepEqual(fitModelPlacement(options),[-3.5,0,0]);
  assert.equal(fitModelPlacement({...options,exact:true}),null);
  assert.deepEqual(fitModelPlacement({...options,requested:[-.25,0,4.1],exact:true}),[-.25,0,4.1]);
  assert.equal(fitModelPlacement({...options,bounds:room,ground:{minX:-2,maxX:2,minZ:-2,maxZ:2}}),null);
  assert.equal(fitModelPlacement({...options,bounds:room,ground:{...outdoor,maxY:5}}),null);
});

test('an off-origin model is grounded without rounding its placement into the floor',()=>{
  const bounds={min:[0,-.25,0],max:[1,.5,2]},requested=[1,0,-2];
  const position=fitModelPlacement({bounds,layout:home,ground:outdoor,requested});
  const model=makeBuilderPiece('hosted-model',{placeId:'test-home',thingId:'test-model',position});
  assert.deepEqual(model.transform.position,[1,.078125,-2]);
  const [x,y,z]=model.transform.position;
  const placement=hostedModelPlacement(home,{position:[x,z],elevation:y,scale:2,facing:Math.PI/2});
  const volume=modelPlacementBounds(bounds,placement);
  assert.ok(Math.abs(volume.maxX-volume.minX-4)<1e-9);
  assert.ok(Math.abs(volume.maxZ-volume.minZ-2)<1e-9);
  assert.equal(modelPlacementBounds(bounds,hostedModelPlacement(home,{position:[x,z],elevation:y})).minY,0);
});
