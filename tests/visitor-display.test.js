import test from 'node:test';import assert from 'node:assert/strict';
import {ROOMS} from '../src/data.js';import {scores,pair} from '../src/scores.js';import {seedProfiles,ProfileStore} from '../src/profiles.js';
import {selectContent,contentCascade} from '../src/content.js';import {blockHTML} from '../src/block-renderer.js';import {templateLayout} from '../src/template-draft.js';import {composeBuilderRoom} from '../src/build-projection.js';import {makeBuilderPiece} from '../src/builder-pieces.js';
import {revealChoice,isRevealed} from '../src/lens-reveals.js';import {declarationGaps,amberTag,thresholdHTML} from '../src/threshold-view.js';
const lens=()=>({...seedProfiles()[0],profileId:'seed-me',playAs:'visitor',limits:scores({disturbing:pair(1,1)}),hard:scores({disturbing:pair(2,2)})});
function shelf(){
 const r={...structuredClone(ROOMS.canopy),id:'visitor-display',ownerId:'owner',content:scores(),measured:scores(),blocks:[],kitPieces:[],parentPlaceId:null,layout:{...ROOMS.canopy.layout,interior:{templateRoom:{width:5,depth:5,height:3.2,palette:'Linen',lighting:'Daylight',windows:[],entryOffset:0}}}};
 const host=makeBuilderPiece('shelf',{placeId:r.id,id:'host',settings:{title:'Shelf'}});host.anchor={posture:'floor',wall:'back',offset:0};
 const children=[['soft',2],['hard',3],['clear',0]].map(([id,amount])=>{const p=makeBuilderPiece('page-card',{placeId:r.id,id,settings:{title:id+' PRIVATE TITLE'},content:scores({disturbing:pair(amount,amount)})});p.block.body=id+' PRIVATE BODY';p.anchor={posture:'surface',hostId:'host',tier:1,offset:[0,0]};return p;});
 return composeBuilderRoom(r,[host,...children]);
}
test('real Builder fixture records share top-down absence, neutral frosting, and the existing shelf reflow',()=>{
 const r=shelf(),l=lens(),view=selectContent(r,l);assert.deepEqual(view.blocks.map(b=>b.id),['host','soft','clear']);
 assert.equal(view.cascade.pieceState('soft').state,'frosted');assert.equal(view.cascade.pieceAllows({id:'soft'}),true);assert.equal(view.cascade.pieceAllows('hard'),false);
 const html=view.blocks.map(b=>blockHTML(b,r,l)).join('');assert.match(html,/Held back by your Lens/);assert.doesNotMatch(html,/soft PRIVATE|hard PRIVATE/);assert.match(html,/clear PRIVATE BODY/);assert.equal(view.omitted.content,0);
 const withFloor=templateLayout(r,r.kitPieces,{allows:view.cascade.pieceAllows}),neverThere=templateLayout(r,r.kitPieces.filter(p=>p.id!=='hard'));assert.deepEqual(withFloor,neverThere);
 const raw=r.blocks.find(b=>b.id==='soft'),choice=revealChoice(r,raw,'room',l),shown={...l,lensReveals:[choice]};assert.equal(contentCascade(r,shown).state('soft').state,'visible');assert.equal(contentCascade(r,shown).state('hard').state,'absent');
 r.blocks.find(b=>b.id==='host').content.disturbing=pair(3,3);assert.deepEqual(selectContent(r,shown).blocks,[]);assert.equal(blockHTML(raw,r,shown),'');
 const owner={...shown,profileId:'owner'};assert.deepEqual(selectContent(r,owner).blocks,[]);
});
test('private persistent choices are per profile, content-bound and never grants or owner-visible receipts',async()=>{
 const values=new Map(),storage={getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v)},profiles=new ProfileStore(()=>storage);await profiles.switchProfile('seed-me');
 const r=shelf(),b=r.blocks.find(b=>b.id==='soft'),l=lens(),choice=revealChoice(r,b,'always',l),before=profiles.entries.length;
 await profiles.rememberReveal(choice);assert.equal(profiles.entries.length,before);assert.equal(isRevealed(r,b,{...l,lensReveals:profiles.active().lensReveals}),true);
 const restored=new ProfileStore(()=>storage);assert.deepEqual(restored.active().lensReveals,[choice]);await restored.switchProfile('seed-visitor');assert.equal(restored.active().lensReveals?.length??0,0);
 const changed={...b,body:'Changed content'};assert.equal(isRevealed(r,changed,{...l,lensReveals:[choice]}),false);
 const lowered={...l,lensReveals:[choice],hard:scores()};assert.equal(contentCascade(r,lowered).state('soft').state,'absent');
 await assert.rejects(profiles.rememberReveal(revealChoice(r,b,'once',l)),/temporary peek/);
});
test('Source authorization is a floor evaluated before a soft placeholder or remembered peek',()=>{
 const r=shelf(),b=r.blocks.find(b=>b.id==='soft'),l=lens();
 b.source={mode:'snapshot',visibility:'private',owner:'other-owner',sourceId:'private-source',itemId:'private-item'};
 const choice=revealChoice(r,b,'always',l),privateLens={...l,lensReveals:[choice]};
 assert.equal(contentCascade(r,privateLens).state('soft').state,'absent');
 assert.equal(blockHTML(b,r,privateLens),'');
});
test('Referenced peeks keep the original Thing identity and the viewing Place scope',()=>{
 const first=shelf(),second=shelf(),l=lens();second.id='other-viewing-place';
 const origin={placeId:'original-place',thingId:'original-thing'};
 for(const r of [first,second])r.kitPieces.find(p=>p.id==='soft').ref=origin;
 const b=first.blocks.find(b=>b.id==='soft'),other=second.blocks.find(b=>b.id==='soft');
 const roomChoice=revealChoice(first,b,'room',l);
 assert.equal(roomChoice.subject,JSON.stringify(['original-place','original-thing']));
 assert.equal(isRevealed(first,b,{...l,lensReveals:[roomChoice]}),true);
 assert.equal(isRevealed(second,other,{...l,lensReveals:[roomChoice]}),false);
 const fromOriginal=revealChoice(first,b,'room',{...l,viewingPlaceId:second.id});
 assert.equal(fromOriginal.place,second.id);
 assert.equal(isRevealed(second,other,{...l,lensReveals:[fromOriginal]}),true);
 const always=revealChoice(first,b,'always',l);
 assert.equal(isRevealed(second,other,{...l,lensReveals:[always]}),true);
 other.body+=' changed';assert.equal(isRevealed(second,other,{...l,lensReveals:[always]}),false);
});
test('Threshold names an actual measurement gap and soft holds; hard-only omissions leave no note',()=>{
 assert.equal(amberTag(scores(),null),'');assert.equal(amberTag(scores(),scores()),'');assert.match(amberTag(scores(),scores({sensory:pair(1,0)})),/class="amber-tag".*Declaration gap/);assert.doesNotMatch(amberTag(scores(),scores({sensory:pair(1,0)})),/%/);
 assert.deepEqual(declarationGaps(scores(),scores({sensory:pair(1,0)})),['Sensory amount: declared 0, measured 1']);
 const r=shelf();ROOMS['visitor-display']=r;
 try{let html=thresholdHTML(r,lens());assert.match(html,/Owner’s declaration/);assert.match(html,/unmeasured/);assert.match(html,/Some Things inside are held back/);
 r.blocks.find(b=>b.id==='soft').content=scores();html=thresholdHTML(r,lens());assert.doesNotMatch(html,/Some Things|hard PRIVATE|soft PRIVATE/);
 r.content.disturbing=pair(3,3);assert.equal(thresholdHTML(r,lens()),'');
 }finally{delete ROOMS['visitor-display'];}
});
