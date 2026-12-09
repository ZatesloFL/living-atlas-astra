import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveTemplateLayout,snapTemplateAnchor,validTemplateAnchor,visibleTemplatePieces} from '../src/template-anchors.js';
import {roomGeometry} from '../src/template-room.js';
import {templatePieceBounds,templatePieceMount,TEMPLATE_PIECES} from '../src/template-pieces.js';

const piece=(id,kind,anchor,overrides={})=>{
  const settings={...TEMPLATE_PIECES[kind].defaultSettings,...overrides};
  return {id,kind,anchor,dimensions:templatePieceBounds(kind,settings),mount:templatePieceMount(kind,settings)};
};
const floor=offset=>({posture:'floor',offset});
const wall=(wall,along,height)=>({posture:'wall',wall,along,height});
const surface=(hostId,tier)=>({posture:'surface',hostId,...(tier===undefined?{}:{tier})});
const lookup=(result,id)=>result.placements.find(placement=>placement.id===id);

test('wall-hung boards move or narrow around a new window while retaining relative anchors',()=>{
  const board=piece('pin','pinboard',wall('back',.5,1.4),{width:1.4});
  const base=roomGeometry({proportions:'Standard'});
  assert.deepEqual(lookup(resolveTemplateLayout(base,[board]),'pin').position,[0,1.4,-2.5]);
  const tall=roomGeometry({proportions:'Standard',windows:[{wall:'back',style:'Tall'}]});
  const moved=resolveTemplateLayout(tall,[board]);
  assert.equal(lookup(moved,'pin').size.width,1.4);
  assert.ok(lookup(moved,'pin').position[0]<-.9);
  assert.deepEqual(moved.adjustments,[{id:'pin',reason:'wall-position-adjusted'}]);

  const wide=roomGeometry({proportions:'Cozy',windows:[{wall:'back',style:'Wide'}]});
  board.dimensions.width=2.5;
  const narrow=resolveTemplateLayout(wide,[board]);
  const placement=lookup(narrow,'pin');
  assert.ok(placement.size.width>=.8&&placement.size.width<1);
  assert.equal(narrow.adjustments[0].reason,'pinboard-narrowed');
  assert.equal(board.anchor.along,.5);

  const entry=resolveTemplateLayout(base,[piece('frontBoard','pinboard',wall('front',.5,1.4))]);
  assert.ok(Math.abs(lookup(entry,'frontBoard').position[0])>=1.34);
});

test('floor drops face inwards near walls and a resized room keeps the landing and other objects clear',()=>{
  const before=roomGeometry({proportions:'Open'}),after=roomGeometry({proportions:'Cozy'});
  const shelf=piece('shelf','shelf',{posture:'floor',wall:'back',offset:2.9},{width:.8});
  const drop=snapTemplateAnchor(after,shelf,{point:[-1.7,0,0]});
  assert.deepEqual(drop,{posture:'floor',wall:'left',offset:0});
  assert.equal(lookup(resolveTemplateLayout(after,[{...shelf,anchor:drop}]),'shelf').yaw,Math.PI/2);
  assert.equal(lookup(resolveTemplateLayout(before,[shelf]),'shelf').position[0],2.9);

  const table=piece('table','surface',floor([0,1.5])),second=piece('second','surface',floor([0,1.5]));
  const resized=resolveTemplateLayout(after,[shelf,table,second]);
  assert.equal(resized.conflicts.length,0);
  assert.ok(lookup(resized,'shelf').position[0]<=after.width/2-.4);
  assert.equal(resized.adjustments.length,3);
  const [one,two]=['table','second'].map(id=>lookup(resized,id).bounds);
  assert.ok(one.maxX<two.minX||one.minX>two.maxX||one.maxZ<two.minZ||one.minZ>two.maxZ);
  for(const bounds of [one,two]) {
    assert.ok(bounds.maxX<after.landing.minX||bounds.minX>after.landing.maxX||bounds.maxZ<after.landing.minZ);
  }
});

test('shelf overflow goes to the Inbox and hard-floor removals cascade and reflow neighbours',()=>{
  const room=roomGeometry({proportions:'Open'}),shelf=piece('s','shelf',floor([0,-1.5]),{tiers:1,width:.8,layout:'Cubby'});
  const crate={id:'crate',kind:'inbox-crate',anchor:floor([2,0]),dimensions:{width:.4,height:.4,depth:.4}};
  const boxes=['a','b','c'].map(id=>piece(id,'box-bundle',surface('s',1)));
  const fit=resolveTemplateLayout(room,[shelf,crate,...boxes]);
  assert.equal(lookup(fit,'a').tier,1);
  assert.ok(lookup(fit,'a').position[0]<-.15);
  assert.ok(lookup(fit,'b').position[0]>.15);
  assert.deepEqual(fit.overflow,[{id:'c',hostId:'s',inboxId:'crate',reason:'shelf-full'}]);
  const reflow=resolveTemplateLayout(room,[shelf,crate,...boxes],{allows:item=>item.id!=='a'});
  assert.equal(reflow.overflow.length,0);
  assert.deepEqual(lookup(reflow,'b').position,lookup(fit,'a').position);
  assert.deepEqual(lookup(reflow,'c').position,lookup(fit,'b').position);
  const cascade=resolveTemplateLayout(room,[shelf,crate,...boxes],{allows:item=>item.id!=='s'});
  assert.deepEqual(cascade.placements.map(item=>item.id),['crate']);
  assert.deepEqual(cascade.conflicts,[]);
  assert.deepEqual(cascade.overflow,[]);
  assert.equal(visibleTemplatePieces([shelf,crate,...boxes],item=>item.id!=='s').length,1);
});

test('drops choose a shelf tier or the vertical Pinboard plane without storing room coordinates',()=>{
  const room=roomGeometry({proportions:'Open'});
  const shelf=piece('s','shelf',floor([0,-2]),{tiers:3});
  const board=piece('board','pinboard',wall('left',.5,1.4));
  const card=piece('card','page-card',surface('board'));
  const {placements}=resolveTemplateLayout(room,[shelf,board]);
  const shelfDrop=snapTemplateAnchor(room,card,{point:[.1,.51,-2],hostId:'s'},placements);
  assert.deepEqual(shelfDrop,{posture:'surface',hostId:'s',offset:[.1,0],tier:2});
  const boardDrop=snapTemplateAnchor(room,card,{point:[-3.93,1.4,-.35],hostId:'board'},placements);
  assert.equal(boardDrop.hostId,'board');
  assert.ok(Math.abs(boardDrop.offset[0]-.35)<1e-8);
  const pinned=lookup(resolveTemplateLayout(room,[board,{...card,anchor:boardDrop}]),'card');
  assert.equal(pinned.mount,'pinboard');
  assert.ok(pinned.position[0]>-4&&pinned.position[0]<-3.9);
  assert.equal(pinned.yaw,Math.PI/2);
  assert.equal(validTemplateAnchor({...shelfDrop,tier:6}),false);
});

test('the whole mounted footprint stays on a Round Surface',()=>{
  const room=roomGeometry({proportions:'Open'});
  const table=piece('table','surface',floor([0,0]),{shape:'Round',width:.65});
  const bundle=piece('bundle','box-bundle',{...surface('table'),offset:[.3,.3]});
  const pinned=lookup(resolveTemplateLayout(room,[table,bundle]),'bundle');
  assert.ok(pinned.position[0]>0&&pinned.position[2]>0);
  assert.ok(Math.hypot(pinned.position[0]+bundle.dimensions.width/2,pinned.position[2]+bundle.dimensions.depth/2)<.325);
});
