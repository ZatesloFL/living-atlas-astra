import test from 'node:test';import assert from 'node:assert/strict';
import {Vector3} from '../vendor/three/three.module.min.js';
import {ROOMS} from '../src/data.js';import {seedProfiles} from '../src/profiles.js';import {scores,pair} from '../src/scores.js';
import {makeBuilderPiece} from '../src/builder-pieces.js';import {composeBuilderRoom} from '../src/build-projection.js';import {drawBuilderFixtures} from '../src/builder-fixtures.js';
import {roomParameters} from '../src/template-room.js';import {selectContent} from '../src/content.js';import {visitorFixtureOptions,drawAuthoredFrost,frostMarker,frostSubject} from '../src/visitor-frost-world.js';
import {exhibitPlacement} from '../src/kit-placement.js';

const base={...structuredClone(ROOMS.canopy),id:'frost-render',parentPlaceId:null,ownerId:'other-owner',versions:undefined,content:scores(),measured:scores(),blocks:[],kitPieces:[],layout:{interior:{templateRoom:roomParameters({proportions:'Open'}),bays:[]}}};
const reader={...seedProfiles()[0],profileId:'visitor',playAs:'visitor',limits:scores(),hard:scores({disturbing:pair(2,2)})};
function fixture(){
 const pieces=[];
 for(const [id,kind,anchor] of [['shelf','shelf',{posture:'floor',offset:[-1,-1]}],['board','pinboard',{posture:'wall',wall:'back',along:.6,height:1.4}]]){
  const host=makeBuilderPiece(kind,{placeId:base.id,id,settings:{width:1.3}});host.anchor=anchor;pieces.push(host);
  for(const [state,amount] of [['soft',1],['hard',3],['clear',0]]){
   const child=makeBuilderPiece(kind==='shelf'?'box-bundle':'page-card',{placeId:base.id,id:id+'-'+state,settings:{title:state+' SECRET TITLE'},content:scores({disturbing:pair(amount,amount)})});child.anchor={posture:'surface',hostId:id,tier:1,offset:[0,0]};pieces.push(child);
  }
 }
 return pieces;
}
function draw(room){
 const view=selectContent(room,reader),calls=[],world={lens:reader,placement:{slot:[0,0],scale:1,facing:0,elevation:0},transform(x,y,z){return new Vector3(x,y,z).applyAxisAngle(new Vector3(0,1,0),this.placement.facing).add(new Vector3(this.placement.slot[0],this.placement.elevation,this.placement.slot[1]));}};
 for(const method of ['box','add','block','label'])world[method]=(...args)=>calls.push({method,args,position:world.placement.slot,elevation:world.placement.elevation});
 drawBuilderFixtures(world,room,room.id,new Map(view.blocks.map(b=>[b.id,b])),visitorFixtureOptions(room,room.id,view));return calls;
}
test('The actual Builder draw uses neutral frosting and hard reflow for both Shelf and Pinboard',()=>{
 const pieces=fixture(),room=composeBuilderRoom(base,pieces),actual=draw(room);
 assert.deepEqual(actual,draw(composeBuilderRoom(base,pieces.filter(p=>!p.id.endsWith('-hard')))));
 assert.doesNotMatch(JSON.stringify(actual),/hard SECRET|soft SECRET|shelf-hard|board-hard/);
 for(const id of ['shelf-soft','board-soft']){
  const marker=frostMarker(base.id,id),parts=actual.filter(call=>call.method==='box'&&call.args[8]===marker),label=actual.find(call=>call.method==='label'&&call.args[5]===marker);
  assert.equal(parts.length,3);assert.equal(label.args[0],'Held back by your Lens');assert.deepEqual(frostSubject(marker),{room:base.id,thing:id,viewingPlace:base.id});
 }
 room.blocks.filter(b=>b.id==='shelf'||b.id==='board').forEach(b=>b.content=scores({disturbing:pair(3,3)}));assert.deepEqual(draw(room),[]);
});
test('Fixed authored bays use their existing transforms for neutral holds, with no hard marker or content read',()=>{
 const calls=[],parent={slot:[4,7],scale:2,facing:Math.PI/2,elevation:.2},placement={block:'soft',position:[1,2],scale:.8,facing:.3,elevation:.4};
 const room={...base,layout:{components:[placement,{block:'hard',position:[2,2]}]},sourcePlacements:[{blockId:'soft',position:[1,2]}]};
 const world={placement:parent,transform(x,y,z){return {x,y,z};}};
 for(const method of ['box','block','label'])world[method]=(...args)=>calls.push({method,args,placement:world.placement});
 const view={blocks:[{id:'soft',frosted:true}]};
 drawAuthoredFrost(world,room,'room-key',view);
 assert.equal(world.placement,parent);assert.equal(calls.filter(c=>c.method==='box').length,3);
 assert.deepEqual(calls[0].placement,{...exhibitPlacement(parent,placement),style:null});
 assert.doesNotMatch(JSON.stringify(calls),/hard/);
 const tag=calls.find(c=>c.method==='label');assert.equal(tag.args[0],'Held back by your Lens');
 assert.deepEqual(frostSubject(tag.args[5]),{room:'room-key',thing:'soft',viewingPlace:'room-key'});
});
