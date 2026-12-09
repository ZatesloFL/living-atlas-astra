import {resolveVisitorCascade} from './visitor-cascade.js';
import {isRevealed} from './lens-reveals.js';
import {permission} from './permissions.js';
import {viewRoom} from './audience.js';
import {sourceVisible} from './source-media.js';
import {displayDecision} from './standing-policy.js';
import {standingState,targetRef} from './standing-records.js';
import {AXES,exceeds,validPair} from './scores.js';
import {ROOMS,DIMENSIONS} from './data.js';
import {accessSettings,identityOf} from './identity.js';
import {contentScore,roomVisible,visibleEdge} from './rules.js';
import {rating,admissionPolicy,doorPolicy,containingPlaces} from './admission.js';
const order={core:0,supporting:1,detail:2},depths={Glance:0,Standard:1,Deep:2};
export function blockAccess(block,room,lens){
 const access=accessSettings(lens,room),hard=[],soft=[],display=displayDecision(standingState(lens),targetRef(room,block));
 if(block.admission){const own=doorPolicy({...block,id:room.id+'#'+block.id},lens);if(own.blocked)hard.push(own.description);}
 for(const [key,label] of DIMENSIONS){const score=rating(block,key,room,lens);if(!validPair(score)){hard.push(label+' invalid score');soft.push(label+' invalid score');continue;}for(const axis of AXES){if(access.hard[key][axis]!==null&&score[axis]>access.hard[key][axis])hard.push(label+' '+axis);if(score[axis]>access.limits[key][axis])soft.push(label+' '+axis);}}
 return {hidden:hard.length>0||!!display?.excluded,soft:soft.length>0,withheld:!hard.length&&!display?.excluded&&admissionPolicy(room,lens).mode==='filtered'&&soft.length>0,displayExcluded:!!display?.excluded,displayBy:display?.published?display.name:'Place owner',reasons:hard.length?hard:soft};
}
// The hero and the block reader share exactly the same soft-preview boundary.
// Hard limits are checked separately and can never be approved away.
export function blockNeedsPreview(block,room,lens,{approved=false,softApproved=new Set()}={}){
 return blockAccess(block,room,lens).soft&&!isRevealed(room,block,lens)&&!softApproved.has(block.id)&&!permission(room,lens).owner;
}
// Public adapter: block IDs and kit piece IDs are separate namespaces. Lane B
// consumes pieceAllows / pieceState from this SAME snapshot before packing.
export function contentCascade(room,lens,blocks=room.blocks??[],{softApproved=new Set()}={}){
 const key=Object.keys(ROOMS).find(k=>ROOMS[k].id===room.id)??room.id,catalog={...ROOMS,[key]:room},chain=containingPlaces(key,catalog);
 const placeId=r=>'place:'+r.id,thingId=id=>'thing:'+id,pieceId=id=>'piece:'+id;
 const ancestors=(chain??[]).filter(k=>k!==key).map(k=>viewRoom(catalog[k],lens));
 const places=[...ancestors,room],nodes=places.map((r,i)=>({id:placeId(r),parents:i?[placeId(places[i-1])]:chain===null?['missing-parent']:[],kind:'place',value:r}));
 const fixtures=new Map((room.builderFixtures??[]).map(p=>[p.id,p.block]));
 const pieces=room.kitPieces??[];
 const byBlock=new Map(pieces.map(p=>[fixtures.get(p.id)??p.ref?.thingId,p]));
 const blockNode=id=>byBlock.has(id)?pieceId(byBlock.get(id).id):thingId(id);
 for(const block of blocks){
  const piece=byBlock.get(block.id),host=piece?.anchor?.hostId;
  nodes.push({id:blockNode(block.id),parents:[placeId(room),...(host?[pieceId(host)]:[])],kind:'thing',value:block});
 }
 const state=resolveVisitorCascade(nodes,{
  hard:n=>{
   if(n.kind==='piece')return false;
   if(n.kind==='thing')return !sourceVisible(n.value,room,lens)||blockAccess(n.value,room,lens).hidden;
   const r=n.value,a=accessSettings(lens,r),rKey=Object.keys(ROOMS).find(k=>ROOMS[k].id===r.id);
   return !!rKey&&!roomVisible(rKey,lens)||!permission(r,lens).canLook||doorPolicy(r,lens).blocked||DIMENSIONS.some(([k])=>{const score=rating(r,k,null,lens);return !validPair(score)||AXES.some(axis=>a.hard[k][axis]!==null&&score[axis]>a.hard[k][axis]);});
  },
  // Place soft agreements are handled at its Threshold. Within the admitted
  // view, each Thing is held at its own dials (which inherit missing scores).
  soft:n=>n.kind==='thing'&&blockAccess(n.value,room,lens).soft,
  owns:n=>n.kind==='thing'&&permission(room,lens).owner,
  revealed:n=>n.kind==='thing'&&(isRevealed(room,n.value,lens)||softApproved.has(n.value.id))
 });
 return {state:id=>state.state(blockNode(typeof id==='string'?id:id?.id)),pieceState:piece=>state.state(pieceId(typeof piece==='string'?piece:piece?.id)),pieceAllows:piece=>state.allows(pieceId(typeof piece==='string'?piece:piece?.id)),placeState:state.state(placeId(room))};
}
export function selectContent(room,lens,blocks=room.blocks??[],options={}){
 const shown=[],omitted={depth:0,content:0,show:0,trust:0},cascade=contentCascade(room,lens,blocks,options);
 for(const block of blocks){
  const display=cascade.state(block.id);if(display.state==='absent')continue;
  if((order[block.importance]??1)>(depths[lens.depth]??1)){omitted.depth++;continue;}
  const author=block.author??room.author;
  if(author&&!author.isAgent&&lens.show?.[identityOf(author).display]===false){omitted.show++;continue;}
  const trust=block.trust??{},kind=lens.trustFrom??'Author';
  if(block.importance!=='core'&&((kind==='Academic'&&!trust.academic)||(kind==='Vouched'&&!(trust.vouches>0))||(kind==='Community'&&!(trust.community>0)))){omitted.trust++;continue;}
  if(display.state==='frosted'){shown.push({id:block.id,type:'frosted',importance:block.importance,filtered:true,frosted:true});continue;}
  shown.push(block);
 }
 return {blocks:shown,omitted,cascade};
}

export function roomEntry(id,lens,edges){
 if(!ROOMS[id]||!roomVisible(id,lens))return {state:'hidden',type:null,reasons:['Outside your lens']};
 const edge=edges.find(e=>e.to===id)??{to:id,type:'seamless'};
 return visibleEdge(edge,lens);
}
export class ContentStore {
 constructor(rooms=ROOMS){this.rooms=rooms;this.overrides=new Map();this.listeners=new Set();this.tokens=new Map();}
 blocks(id,base=this.rooms[id]?.blocks){return base?.map(b=>({...b,...this.overrides.get(id+':'+b.id)}))??[];}
 subscribe(fn){this.listeners.add(fn);return()=>this.listeners.delete(fn);}
 emit(id){for(const fn of this.listeners)fn(id);}
 async load(id,blockId,loader){
  const key=id+':'+blockId,token=Symbol();this.tokens.set(key,token);this.overrides.set(key,{state:'pending'});this.emit(id);
  try{const payload=await loader();if(this.tokens.get(key)!==token)return;const original=[...(this.rooms[id]?.blocks??[]),...(this.rooms[id]?.versions??[]).flatMap(v=>v.blocks??[])].find(b=>b.id===blockId);if(!original)throw new Error('Unknown content block');
   // Loader changes representations/body only. Authorship, type, importance and access
   // metadata remain in the catalog until a future source adapter validates them.
   this.overrides.set(key,{state:'ready',body:payload?.body??original.body,reps:{...original.reps,...payload?.reps}});
  }catch(error){if(this.tokens.get(key)!==token)return;this.overrides.set(key,{state:'error',error:'Content could not be loaded. A text fallback is shown.'});}
  this.emit(id);
 }
}
export const contentStore=new ContentStore();
