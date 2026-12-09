import assert from 'node:assert/strict';
import test from 'node:test';
import {Vector3} from '../vendor/three/three.module.min.js';
import {composeBuilderRoom} from '../src/build-projection.js';
import {Builder} from '../src/builder.js';
import {builderFixtureCascadeNodes,drawBuilderFixtures} from '../src/builder-fixtures.js';
import {makeBuilderPiece} from '../src/builder-pieces.js';
import {selectContent} from '../src/content.js';
import {PRESETS,ROOMS} from '../src/data.js';
import {scores} from '../src/scores.js';
import {roomParameters} from '../src/template-room.js';
import {resolveVisitorCascade} from '../src/visitor-cascade.js';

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

function draw(room,blocks=blockMap(room),options) {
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
  drawBuilderFixtures(world,room,room.id,blocks,options);
  assert.equal(world.placement,placement);
  return calls;
}

function visitorCascade(room,{hard=[],soft=[],ancestors=[]}={}) {
  return resolveVisitorCascade([
    ...ancestors,{id:room.id,parents:room.parentPlaceId?[room.parentPlaceId]:[]},...builderFixtureCascadeNodes(room)
  ],{
    hard:node => hard.includes(node.pieceId ?? node.id),
    soft:node => soft.includes(node.pieceId ?? node.id)
  });
}

const labelFor = (calls,room,id) => calls.find(call => call.method==='label' && call.args[5]===`exhibit:${room.id}:${id}`);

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
  assert.deepEqual(draw(room,blockMap(room),{cascade:visitorCascade(room,{hard:['shelf','board']})}),[]);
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
  assert.deepEqual(draw(room,blockMap(room),{cascade:visitorCascade(room,{hard:['held-box','held-card']})}),actual);
  const ordinary = draw(room);
  assert.ok(!labelFor(ordinary,room,'last-box'),'The third box originally overflowed the shelf.');
  assert.ok(labelFor(actual,room,'last-box'),'The box takes the slot freed by the removed child.');
  assert.notDeepEqual(labelFor(actual,room,'last-card'),labelFor(ordinary,room,'last-card'));
  assert.deepEqual(room,before);
});

test('Frosted Shelf and Pinboard items use the same slots and leave their neighbours in place',() => {
  const room = composeBuilderRoom(base,catalog), ordinary = draw(room);
  const held = ['held-box','held-card'], blocks = blockMap(room), frosted = [];
  for (const id of held) blocks.delete(id);
  const cascade = visitorCascade(room,{soft:held});
  const shown = draw(room,blocks,{cascade,drawFrosted(world,item){
    assert.equal(item.display.label,'Held back by your Lens');
    assert.equal(item.display.peekable,true);
    assert.equal(world.placement.style,null);
    assert.ok(item.size.width>0);
    frosted.push({id:item.ref.thingId,mount:item.mount,slot:world.placement.slot,y:world.placement.elevation});
  }});
  assert.deepEqual(frosted,held.map((id,i) => {
    const {slot,y} = labelFor(ordinary,room,id);
    return {id,mount:i===0?'shelf':'pinboard',slot,y};
  }));
  assert.deepEqual(shown,ordinary.filter(call => !held.some(id => call.args.includes(`exhibit:${room.id}:${id}`))));
  assert.deepEqual(draw(room,blocks,{cascade}),shown,'The seam is optional and its absence does not change the packing.');
  assert.equal(labelFor(shown,room,'last-box'),undefined,'The retained box slot still keeps the third box off the shelf.');
});

test('The drawing hook omits descendants of a frosted container and all fixtures in a hard-filtered Place',() => {
  const parentPlaceId = 'fixture-cascade-parent';
  const room = {...composeBuilderRoom(base,catalog),parentPlaceId};
  const ancestors = [{id:parentPlaceId}], blocks = blockMap(room), frosted = [];
  const shows = draw(room,blocks,{cascade:visitorCascade(room,{soft:['board'],ancestors}),
    drawFrosted:(_world,item) => frosted.push(item.ref.thingId)});
  assert.deepEqual(frosted,['board']);
  assert.ok(labelFor(shows,room,'shelf'));
  for (const id of ['board','first-card','held-card','last-card']) assert.equal(labelFor(shows,room,id),undefined);
  assert.deepEqual(draw(room,blocks,{cascade:visitorCascade(room,{hard:[parentPlaceId],ancestors}),
    drawFrosted:() => assert.fail('An absent Place offered a peek.')}),[]);
});

test('Frosting bypasses sign text, photo, video, page and model drawing even when payloads are present',() => {
  const kinds = ['sign','hosted-photo','hosted-video','hosted-page','hosted-model'];
  const room = {...base,layout:{},builderFixtures:kinds.map((kind,i)=>({id:`placement-${kind}`,kind,block:`thing-${kind}`,
    position:[i,0],elevation:0,facing:0,scale:1})),kitPieces:[{id:'placement-hosted-model',
    ref:{placeId:'source-room',thingId:'original-model'}}]};
  const privateBlock = new Proxy({}, {get:(_block,key) => assert.fail(`Read blocked payload field ${String(key)}`)});
  const blocks = new Map(room.builderFixtures.map(piece => [piece.block,privateBlock]));
  const items = [];
  const calls = draw(room,blocks,{cascade:visitorCascade(room,{soft:room.builderFixtures.map(piece=>piece.id)}),
    drawFrosted(world,item){
      items.push(item.ref);
      assert.deepEqual(Object.keys(item).sort(),['display','id','mount','ref','size','viewingPlaceId']);
      assert.equal(item.viewingPlaceId,room.id);
      assert.equal(item.size,null);
      assert.equal(world.placement.style,null);
      world.box(0,.2,0,.4,.4,.4,'#889ca3','glass',item.id);
    }});
  assert.deepEqual(items,[...room.builderFixtures.slice(0,-1).map(piece=>({placeId:room.id,thingId:piece.block})),
    {placeId:'source-room',thingId:'original-model'}]);
  assert.equal(calls.length,kinds.length);
  assert.ok(calls.every((call,i)=>call.method==='box' && call.slot[0]===i && call.args[8]===builderFixtureCascadeNodes(room)[i].id));
});

test('The visiting policy adapter keeps only selected frosted slots and matches the hard-filtered catalog',() => {
  const pieces = structuredClone(catalog);
  for (const id of ['held-card','last-card']) {
    pieces.find(piece=>piece.id===id).block.content = scores({violence:{amount:2,graphicness:0}});
  }
  pieces.find(piece=>piece.id==='last-card').block.importance = 'detail';
  const room = composeBuilderRoom(base,pieces);
  const viewer={...structuredClone(PRESETS.Teen),profileId:'fixture-visitor',age:16,depth:'Standard',
    show:{real:true,pseudonym:true,anonymous:true,agent:true}};
  const selection=selectContent(room,viewer),held=[];
  assert.equal(selection.cascade.pieceAllows('last-card'),true,'The selected block map supplies the additional Depth decision.');
  assert.deepEqual(selection.blocks.map(block=>block.id),['board','first-card','held-card']);
  const actual=draw(room,blockMap(selection),{cascade:selection.cascade,drawFrosted(world,item){
    held.push({id:item.ref.thingId,slot:world.placement.slot,y:world.placement.elevation});
  }});
  const seen=new Set(selection.blocks.map(block=>block.id));
  const ordinary=draw(composeBuilderRoom(base,pieces.filter(piece=>seen.has(piece.id))));
  const {slot,y}=labelFor(ordinary,room,'held-card');
  assert.deepEqual(held,[{id:'held-card',slot,y}]);
  assert.deepEqual(actual,ordinary.filter(call=>!call.args.includes(`exhibit:${room.id}:held-card`)));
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
