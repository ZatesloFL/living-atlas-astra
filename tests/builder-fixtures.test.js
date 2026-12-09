import assert from 'node:assert/strict';
import test from 'node:test';
import {Vector3} from '../vendor/three/three.module.min.js';
import {composeBuilderRoom} from '../src/build-projection.js';
import {Builder} from '../src/builder.js';
import {builderFixtureCascadeNodes} from '../src/builder-fixture-view.js';
import {drawBuilderFixtures} from '../src/builder-fixtures.js';
import {makeBuilderPiece} from '../src/builder-pieces.js';
import {PRESETS,ROOMS} from '../src/data.js';
import {scores} from '../src/scores.js';
import {roomParameters} from '../src/template-room.js';

const base = {id:'fixture-cascade-room',title:'Synthetic exhibit',district:'makers',ownerId:'fixture-owner',
  visibility:'public',content:scores(),layout:{interior:{templateRoom:roomParameters({proportions:'Open'}),bays:[],arrival:{position:[0,3]}}}};
const hardContent = scores({violence:{amount:3,graphicness:0}});
const piece = (kind,id,anchor,settings,content) => ({...makeBuilderPiece(kind,{placeId:base.id,id,settings,content}),anchor});
const surface = hostId => ({posture:'surface',hostId,offset:[0,0]});
const catalog = [
  piece('shelf','shelf',{posture:'floor',offset:[-1.5,-1]},{width:.8,tiers:1},hardContent),
  ...['first-box','held-box','last-box'].map(id => piece('box-bundle',id,surface('shelf'))),
  piece('pinboard','board',{posture:'wall',wall:'back',along:.65,height:1.4},{width:.8}),
  ...['first-card','held-card','last-card'].map(id => piece('page-card',id,surface('board'))),
];
const blockMap = room => new Map(room.blocks.map(block => [block.id,block]));

function draw(room,blocks=blockMap(room)) {
  const calls=[], placement={slot:[0,0],elevation:0,facing:0,scale:1};
  const world = {placement,lens:{},
    transform(x,y,z) {
      const {scale,facing,slot,elevation} = this.placement;
      return new Vector3(x,y,z).multiplyScalar(scale).applyAxisAngle(new Vector3(0,1,0),facing)
        .add(new Vector3(slot[0],elevation,slot[1]));
    }
  };
  for (const method of ['box','add','label','block']) {
    world[method]=(...args)=>calls.push({method,args,slot:[...world.placement.slot],y:world.placement.elevation});
  }
  drawBuilderFixtures(world,room,room.id,blocks);
  assert.equal(world.placement,placement);
  return calls;
}

test('Shelf and Pinboard rendering matches a catalog without their hard-filtered hosts and children',() => {
  const room = composeBuilderRoom(base,catalog);
  const blocks = blockMap(room);
  const nodes = builderFixtureCascadeNodes(room);
  assert.deepEqual(nodes.find(node => node.pieceId==='last-card').parents,[base.id,nodes.find(node => node.pieceId==='board').id]);
  assert.deepEqual(nodes.find(node => node.pieceId==='last-box').parents,[base.id,nodes.find(node => node.pieceId==='shelf').id]);
  blocks.delete('shelf');
  blocks.set('board',{id:'board',filtered:true});
  assert.ok(blocks.has('last-card') && blocks.has('last-box'));
  assert.deepEqual(draw(room,blocks),draw(composeBuilderRoom(base,[])));
});

test('Removing a child packs both kinds of host again from their published relative anchors',() => {
  const room = composeBuilderRoom(base,catalog);
  const before = structuredClone(room);
  const blocks = blockMap(room);
  blocks.delete('held-box');
  blocks.delete('held-card');
  const actual = draw(room,blocks);
  const counterfactual = composeBuilderRoom(base,catalog.filter(entry => blocks.has(entry.block.id)));
  assert.deepEqual(actual,draw(counterfactual));
  const labelFor = (calls,id) => calls.find(call => call.method==='label' && call.args[5]===`exhibit:${room.id}:${id}`);
  assert.ok(!labelFor(draw(room),'last-box'),'The third box originally overflowed the shelf.');
  assert.ok(labelFor(actual,'last-box'),'The box takes the slot freed by the removed child.');
  assert.notDeepEqual(labelFor(actual,'last-card'),labelFor(draw(room),'last-card'));
  assert.deepEqual(room,before);
});

test('Builder audience review counts mounted Things after the hard-filtered host is removed',t => {
  ROOMS[base.id] = base;
  t.after(() => delete ROOMS[base.id]);
  const viewer = {...structuredClone(PRESETS.Kids),profileId:'fixture-visitor',age:10,depth:'Deep',
    show:{real:true,pseudonym:true,anonymous:true,agent:true}};
  const builder = new Builder({storage:() => null});
  const checks = builder.inspect(base.id,composeBuilderRoom(base,catalog),viewer);
  assert.equal(checks.canEnter,true);
  assert.deepEqual(checks.shown,['board','first-card','held-card','last-card']);
  assert.deepEqual(checks.withheld,['shelf','first-box','held-box','last-box']);
});
