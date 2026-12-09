export const TEMPLATE_WALLS = Object.freeze(['front','right','back','left']);
const gap=.04;
const minimumPinboardWidth=.8;
const snapStep=.1;
const interiorFacing={front:Math.PI,right:-Math.PI/2,back:0,left:Math.PI/2};
const clamp=(value,min,max)=>Math.min(max,Math.max(min,value));
const finite=value=>typeof value==='number'&&Number.isFinite(value);
const pair=value=>Array.isArray(value)&&value.length===2&&value.every(finite);
const overlaps=(a,b)=>a[0]<b[1]&&a[1]>b[0];
const positionAt=(host,x,y,z)=>{
  const cos=Math.cos(host.yaw),sin=Math.sin(host.yaw),[hx,hy,hz]=host.position;
  return [hx+x*cos+z*sin,hy+y,hz+z*cos-x*sin];
};

export function validTemplateAnchor(anchor) {
  if(!anchor||typeof anchor!=='object')return false;
  const wall=TEMPLATE_WALLS.includes(anchor.wall);
  switch(anchor.posture) {
    case 'floor':
      return wall?finite(anchor.offset)&&(anchor.inset===undefined||finite(anchor.inset)&&anchor.inset>=0):
        anchor.wall===undefined&&pair(anchor.offset)&&(anchor.yaw===undefined||finite(anchor.yaw));
    case 'wall':
      return wall&&finite(anchor.along)&&anchor.along>=0&&anchor.along<=1&&finite(anchor.height)&&anchor.height>=0;
    case 'surface':
      return typeof anchor.hostId==='string'&&anchor.hostId.length>0&&
        (anchor.tier===undefined||Number.isInteger(anchor.tier)&&anchor.tier>=1&&anchor.tier<=5)&&
        (anchor.offset===undefined||pair(anchor.offset));
    default:return false;
  }
}

function wallFrame(room,wall) {
  const runsAlongX=wall==='front'||wall==='back',axis=runsAlongX?0:2;
  const half=(runsAlongX?room.width:room.depth)/2;
  const edge=(runsAlongX?room.depth:room.width)/2*(wall==='front'||wall==='right'?1:-1);
  const position=(offset,y,inset=0)=>{
    const normal=edge-Math.sign(edge)*inset;
    return runsAlongX?[offset,y,normal]:[normal,y,offset];
  };
  return {axis,half,edge,position,yaw:interiorFacing[wall]};
}

function rectangle(position,yaw,size) {
  const cos=Math.abs(Math.cos(yaw)),sin=Math.abs(Math.sin(yaw)),[x,y,z]=position;
  const halfWidth=(cos*size.width+sin*size.depth)/2;
  const halfDepth=(cos*size.depth+sin*size.width)/2;
  return {minX:x-halfWidth,maxX:x+halfWidth,minY:y,maxY:y+size.height,minZ:z-halfDepth,maxZ:z+halfDepth};
}

function intersects(a,b) {
  return overlaps([a.minX-gap,a.maxX+gap],[b.minX,b.maxX])&&
    overlaps([a.minY,a.maxY],[b.minY??-Infinity,b.maxY??Infinity])&&
    overlaps([a.minZ-gap,a.maxZ+gap],[b.minZ,b.maxZ]);
}

function clearSpans(min,max,obstacles) {
  const spans=[];
  let cursor=min;
  for(const [start,end] of obstacles.toSorted((a,b)=>a[0]-b[0])) {
    if(end<=cursor||start>=max)continue;
    if(start>cursor)spans.push([cursor,Math.min(start,max)]);
    cursor=Math.max(cursor,end);
  }
  if(cursor<max)spans.push([cursor,max]);
  return spans;
}

function nearestSpan(spans,width,wanted) {
  let nearest=null;
  for(const [min,max] of spans) {
    if(max-min<width-1e-8)continue;
    const x=clamp(wanted,min+width/2,max-width/2);
    if(nearest===null||Math.abs(x-wanted)<Math.abs(nearest-wanted))nearest=x;
  }
  return nearest;
}

function wallPlacement(room,piece,windows,adjustments) {
  const {anchor,dimensions:size}=piece,{wall,along,height}=anchor;
  if(size.height>room.height-2*gap)return null;
  const frame=wallFrame(room,wall),wanted=along*2*frame.half-frame.half;
  const centre=clamp(height,size.height/2+gap,room.height-size.height/2-gap);
  const vertical=[centre-size.height/2,centre+size.height/2];
  const ruled=windows.filter(opening=>overlaps(vertical,[opening.bottom-gap,opening.top+gap]));
  const spans=clearSpans(-frame.half+gap,frame.half-gap,ruled.map(opening=>[opening.min-gap,opening.max+gap]));
  let width=size.width,x=nearestSpan(spans,width,wanted);
  if(x===null&&piece.kind==='pinboard') {
    width=Math.max(0,...spans.map(([min,max])=>max-min));
    if(width>=minimumPinboardWidth)x=nearestSpan(spans,width,wanted);
  }
  if(x===null)return null;
  if(width<size.width)adjustments.push({id:piece.id,reason:'pinboard-narrowed'});
  if(Math.abs(x-wanted)>1e-8||Math.abs(centre-height)>1e-8)adjustments.push({id:piece.id,reason:'wall-position-adjusted'});
  windows.push({min:x-width/2,max:x+width/2,bottom:vertical[0],top:vertical[1]});
  const location=frame.position(x,centre),offset=frame.position(x,vertical[0],size.depth/2);
  return {position:location,yaw:frame.yaw,scale:1,size:{...size,width},
    bounds:rectangle(offset,frame.yaw,{...size,width})};
}

function nearbyFloorCandidate(room,frame,piece,centre,canFit) {
  let best=null,distance=Infinity;
  const consider=(x,z)=>{
    const score=(x-centre[0])**2+(z-centre[2])**2;
    if(score>=distance||!canFit([x,0,z]))return;
    best=[x,0,z];distance=score;
  };
  if(frame) {
    const limit=frame.half-piece.dimensions.width/2;
    if(limit<0)return null;
    const samples=[clamp(piece.anchor.offset,-limit,limit),limit];
    for(let axis=-limit;axis<=limit;axis+=snapStep)samples.push(axis);
    for(const axis of samples){
      const side=centre.slice();side[frame.axis]=axis;
      consider(side[0],side[2]);
    }
  } else {
    for(let x=-room.width/2;x<=room.width/2;x+=snapStep) {
      for(let z=-room.depth/2;z<=room.depth/2;z+=snapStep)consider(x,z);
    }
  }
  return best;
}

function floorPlacement(room,piece,obstacles,adjustments) {
  const {anchor,dimensions:size}=piece;
  if(size.height>room.height-gap)return null;
  const frame=anchor.wall&&wallFrame(room,anchor.wall),yaw=frame?.yaw??anchor.yaw??0;
  const position=frame?frame.position(anchor.offset,0,(anchor.inset??0)+size.depth/2+gap):[anchor.offset[0],0,anchor.offset[1]];
  const canFit=coords=>{
    const bounds=rectangle(coords,yaw,size),halfWidth=room.width/2,halfDepth=room.depth/2;
    return bounds.minX>=-halfWidth&&bounds.maxX<=halfWidth&&bounds.minZ>=-halfDepth&&bounds.maxZ<=halfDepth&&
      !obstacles.some(other=>intersects(bounds,other));
  };
  const selected=canFit(position)?position:nearbyFloorCandidate(room,frame,piece,position,canFit);
  if(!selected)return null;
  if(selected!==position)adjustments.push({id:piece.id,reason:'floor-position-adjusted'});
  return {position:selected,yaw,scale:1,size,bounds:rectangle(selected,yaw,size)};
}

function dock(pane,width,height,wanted,occupied,mode,radius) {
  if(width>pane[0]||height>pane[1])return null;
  const maxX=(pane[0]-width)/2,maxZ=(pane[1]-height)/2;
  const margin=gap-1e-8;
  const onSupport=(x,z)=>radius===undefined||(Math.abs(x)+width/2)**2+(Math.abs(z)+height/2)**2<=radius**2;
  if(!onSupport(0,0))return null;
  const clear=(x,z)=>onSupport(x,z)&&occupied.every(slot=>!overlaps([x-width/2-margin,x+width/2+margin],slot.x)||
    !overlaps([z-height/2-margin,z+height/2+margin],slot.z));
  let selected=[clamp(wanted[0],-maxX,maxX),clamp(wanted[1],-maxZ,maxZ)];
  if(!onSupport(...selected)) {
    let start=0,end=1;
    for(let step=0;step<24;step++){
      const mid=(start+end)/2;
      if(onSupport(selected[0]*mid,selected[1]*mid))start=mid;
      else end=mid;
    }
    selected=selected.map(value=>value*start);
  }
  if(mode==='free'&&clear(...selected))return selected;
  const candidates=(key,limit,half,preferred)=>new Set([-limit,limit,0,preferred,...occupied.flatMap(slot=>[
    slot[key][0]-gap-half,slot[key][1]+gap+half,
  ]).filter(value=>Math.abs(value)<=limit+1e-8)]);
  const xs=[...candidates('x',maxX,width/2,selected[0])].sort((a,b)=>a-b);
  const zs=mode==='shelf'?[selected[1]]:[...candidates('z',maxZ,height/2,selected[1])].sort((a,b)=>b-a);
  let nearest=null,distance=Infinity;
  for(const z of zs)for(const x of xs) {
    if(!clear(x,z))continue;
    if(mode!=='free')return [x,z];
    const score=(x-selected[0])**2+(z-selected[1])**2;
    if(score<distance){nearest=[x,z];distance=score;}
  }
  return nearest;
}

function dockChildren(host,mount,children,results,overflow,conflicts,inboxId) {
  const {size}=host;
  const planes=mount.kind==='shelf'?mount.planes:[mount.height??size.height];
  const divider=mount.divider;
  const saved=planes.map(()=>divider?[{x:[-divider/2,divider/2],z:[-Infinity,Infinity]}]:[]);
  for(const piece of children) {
    const {anchor,dimensions}=piece,onBoard=mount.kind==='pinboard',onShelf=mount.kind==='shelf';
    const wanted=anchor.offset??[0,0],width=dimensions.width,height=onBoard?dimensions.height:dimensions.depth;
    const sideClearance=mount.sideClearance??(onShelf ? .025 : gap);
    const innerWidth=Math.max(0,size.width-2*sideClearance);
    const pane=[innerWidth,onBoard?size.height-gap*2:mount.depth??size.depth];
    const radius=mount.shape==='Round'?size.width/2-gap:undefined;
    const tierIndices=(onShelf&&anchor.tier)?[anchor.tier-1]:planes.map((_,index)=>index);
    const canDock=(!onShelf||dimensions.height<=(mount.clearance??.38))&&
      (!onBoard||['page-card','framed-print'].includes(piece.kind));
    let slot;
    if(canDock)for(const tier of tierIndices) {
      if(!saved[tier])continue;
      const mode=onShelf?'shelf':onBoard&&mount.layout==='Grid'?'grid':'free';
      const hit=dock(pane,width,height,wanted,saved[tier],mode,radius);
      if(!hit)continue;
      const [x,z]=hit;
      saved[tier].push({x:[x-width/2,x+width/2],z:[z-height/2,z+height/2]});
      slot=onBoard?positionAt(host,x,z-height/2,(mount.depth??size.depth)+.004):positionAt(host,x,planes[tier],z);
      results.set(piece.id,{position:slot,yaw:host.yaw,scale:1,size:dimensions,mount:mount.kind,...(onShelf?{tier:tier+1}:{})});
      break;
    }
    if(!slot) {
      if(onShelf)overflow.push({id:piece.id,hostId:host.id,inboxId,reason:'shelf-full'});
      else conflicts.push({id:piece.id,reason:'surface-full'});
    }
  }
}

/** The visitor's filtered containers contribute neither content nor empty shelf slots. */
export function visibleTemplatePieces(pieces,allows) {
  if(!allows)return pieces;
  const visible=new Map(pieces.filter(allows).map(piece=>[piece.id,piece]));
  let changed=true;
  while(changed) {
    changed=false;
    for(const [id,piece] of visible) {
      if(piece.anchor?.posture!=='surface'||visible.has(piece.anchor.hostId))continue;
      visible.delete(id);changed=true;
    }
  }
  return pieces.filter(piece=>visible.has(piece.id));
}

/** Resolve authored relative positions against the rendered room's exact opening and landing geometry. */
export function resolveTemplateLayout(room,pieces,{allows}={}) {
  const visible=visibleTemplatePieces(pieces,allows);
  const occupied=room.landing?[room.landing]:[],positions=new Map(),conflicts=[],adjustments=[],overflow=[];
  const qualified=[];
  for(const piece of visible) {
    if(!validTemplateAnchor(piece.anchor)||!['width','height','depth'].every(key=>finite(piece.dimensions?.[key])&&piece.dimensions[key]>0)){
      conflicts.push({id:piece.id,reason:'invalid-anchor'});
    } else qualified.push(piece);
  }
  const openings=Object.fromEntries(TEMPLATE_WALLS.map(wall=>[wall,[...(room.walls?.[wall]?.openings??[])]]));
  for(const posture of ['wall','floor']) for(const piece of qualified.filter(item=>item.anchor.posture===posture)) {
    const placement=posture==='wall'?wallPlacement(room,piece,openings[piece.anchor.wall],adjustments):floorPlacement(room,piece,occupied,adjustments);
    if(placement) {
      occupied.push(placement.bounds);
      positions.set(piece.id,placement);
    } else conflicts.push({id:piece.id,reason:posture==='wall'?'wall-full':'floor-full'});
  }
  const pending=new Map();
  for(const piece of qualified.filter(candidate=>candidate.anchor.posture==='surface')) {
    const group=pending.get(piece.anchor.hostId)??[];
    group.push(piece);pending.set(piece.anchor.hostId,group);
  }
  const inboxId=qualified.find(piece=>piece.kind==='inbox-crate'&&positions.has(piece.id))?.id??null;
  for(const [hostId,children] of pending) {
    const host=qualified.find(piece=>piece.id===hostId),placement=positions.get(hostId);
    if(placement&&host?.mount) dockChildren({...placement,id:hostId},host.mount,children,positions,overflow,conflicts,inboxId);
    else for(const {id} of children)conflicts.push({id,reason:'surface-unavailable'});
  }
  const placements=qualified.flatMap(({id,anchor,mount})=>{
    const placement=positions.get(id);
    return placement?[{id,anchor,...placement,...(mount?{surface:mount}:{})}]:[];
  });
  return {placements,overflow,conflicts,adjustments};
}

/** Convert a drop in room space into an editable relative anchor. */
export function snapTemplateAnchor(room,piece,{point,wall,hostId,tier,yaw}={},placements=[]) {
  if(!Array.isArray(point)||point.length!==3||!point.every(finite))return null;
  const posture=piece.posture??piece.anchor?.posture,frames=TEMPLATE_WALLS.map(key=>({key,...wallFrame(room,key)}));
  const distance=frame=>Math.abs(point[frame.axis===0?2:0]-frame.edge);
  const frame=TEMPLATE_WALLS.includes(wall)?frames.find(candidate=>candidate.key===wall):
    frames.reduce((nearest,candidate)=>distance(candidate)<distance(nearest)?candidate:nearest);
  if(posture==='wall')return {posture,wall:frame.key,along:clamp((point[frame.axis]+frame.half)/(frame.half*2),0,1),height:Math.max(0,point[1])};
  if(posture==='floor') {
    const [x,,z]=point;
    if(distance(frame)<=(piece.dimensions?.depth??0)/2+.32) {
      return {posture,wall:frame.key,offset:clamp(point[frame.axis],-frame.half,frame.half)};
    }
    return {posture,offset:[x,z],yaw:yaw??piece.anchor?.yaw??0};
  }
  if(posture!=='surface')return null;
  const id=hostId??piece.anchor?.hostId,host=placements.find(placement=>placement.id===id);
  if(!host)return null;
  const [x,y,z]=point.map((value,index)=>value-host.position[index]);
  const cos=Math.cos(host.yaw),sin=Math.sin(host.yaw);
  const offset=[x*cos-z*sin,host.anchor?.posture==='wall'?y:z*cos+x*sin];
  const planes=host.surface?.kind==='shelf'?host.surface.planes:null;
  const chosenTier=tier??(planes?.length?planes.reduce((nearest,plane,index)=>(Math.abs(plane-y)<Math.abs(planes[nearest]-y)?index:nearest),0)+1:undefined);
  const anchor={posture,hostId:id,offset,...(chosenTier===undefined?{}:{tier:chosenTier})};
  return validTemplateAnchor(anchor)?anchor:null;
}
