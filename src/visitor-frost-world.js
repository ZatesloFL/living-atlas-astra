import {ROOMS} from './data.js';
import {builderFixtureCascadeNodes} from './builder-fixtures.js';
import {exhibitPlacement} from './kit-placement.js';

export const frostMarker=(room,thing,viewingPlace=room)=>'lens-peek:'+encodeURIComponent(room)+':'+encodeURIComponent(thing)+':'+encodeURIComponent(viewingPlace);
export function frostSubject(marker){try{const p=marker?.split(':');return p?.length===4&&p[0]==='lens-peek'?{room:decodeURIComponent(p[1]),thing:decodeURIComponent(p[2]),viewingPlace:decodeURIComponent(p[3])}:null;}catch{return null;}}

// The Builder consumes our existing snapshot directly. Only the neutral draw
// and picking route live here; no second policy or packing pass is needed.
export function visitorFixtureOptions(room,roomKey,view){
 const nodes=builderFixtureCascadeNodes(room),byId=new Map(nodes.map(n=>[n.id,n]));
 const wallMounted=new Set((room.kitPieces??[]).filter(p=>p.anchor?.posture==='wall').map(p=>p.id));
 const wallIds=new Set(nodes.filter(n=>wallMounted.has(n.pieceId)).map(n=>n.id));
 return {cascade:view.cascade,drawFrosted:(world,item)=>drawLensFrost(world,{...item,displayRef:byId.get(item.id)?.ref},roomKey,wallIds.has(item.id))};
}

// A neutral opaque volume replaces content; this never blurs real text/media
// into a texture or keeps its original silhouette in a second draw.
export function drawLensFrost(world,item,roomKey,wallMounted=false){
 const pickRef=item.displayRef??item.ref,place=roomKey??Object.keys(ROOMS).find(k=>ROOMS[k].id===pickRef.placeId)??pickRef.placeId;
 const marker=frostMarker(place,pickRef.thingId,item.viewingPlaceId??place);
 const size=item.size??{width:.72,height:.6,depth:.22};
 const width=Math.max(.12,size.width),height=Math.max(.1,size.height),depth=Math.max(.035,size.depth),y=wallMounted?0:height/2;
 world.box(0,y,0,width,height,depth,'#b2c5ca','stone',marker);
 // Soft, broad bands give the neutral panel a frosted finish, not fine detail
 // that shimmers at walking height. All parts join the existing stone batch.
 for(const offset of [-.23,.23])world.box(0,y+height*offset,depth/2+.002,width*.86,height*.09,.004,'#c9d5d5','stone',marker);
 if(!wallMounted&&!item.mount)world.block(0,0,width,depth);
 const p=world.transform(0,y+height/2+.08,depth/2+.02);
 world.label('Held back by your Lens','Tap to ask to peek',p.x,p.y,p.z,marker,Math.max(1.3,width),'#c9d5d5');
}

// Older authored bays and source plinths have fixed public placement records,
// not packed kit slots. Their ordinary renderers already omit held content.
// Use those same published transforms for our neutral visiting marker only.
export function drawAuthoredFrost(world,room,roomKey,view){
 if(!view)return;
 const held=new Set(view.blocks.filter(b=>b.frosted).map(b=>b.id)),parent=world.placement,drawn=new Set();
 for(const piece of [...room.layout.components??[],...room.sourcePlacements??[]]){
  const thing=piece.block??piece.blockId;if(!held.has(thing)||drawn.has(thing))continue;
  drawn.add(thing);world.placement={...exhibitPlacement(parent,piece),style:null};
  try{drawLensFrost(world,{ref:{placeId:room.id,thingId:thing},mount:null,size:{width:.8,height:1.25,depth:.25}},roomKey);}finally{world.placement=parent;}
 }
}
