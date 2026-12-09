import * as THREE from '../vendor/three/three.module.min.js';
import {ROOM_WALL_THICKNESS,roomGeometry,stallParameters} from './template-room.js';

const THICKNESS=ROOM_WALL_THICKNESS;
const TRIM=.065;
const CUT_TOLERANCE=1e-7;

/** Rectangular panel spans around non-overlapping rectangular holes. */
export function panelSpans(min,max,bottom,top,holes) {
  const bounds=[...new Set([min,max,...holes.flatMap(hole=>[hole.min,hole.max])])].sort((a,b)=>a-b);
  const spans=[];
  for(let i=1;i<bounds.length;i++) {
    const left=bounds[i-1],right=bounds[i];
    if(right-left<CUT_TOLERANCE)continue;
    const slice=holes.filter(hole=>hole.min<right&&hole.max>left).sort((a,b)=>a.bottom-b.bottom);
    let start=bottom;
    for(const hole of slice) {
      if(hole.bottom-start>CUT_TOLERANCE)spans.push({min:left,max:right,bottom:start,top:hole.bottom});
      start=Math.max(start,hole.top);
    }
    if(top-start>CUT_TOLERANCE)spans.push({min:left,max:right,bottom:start,top});
  }
  return spans;
}

function wallCoordinates(wall,along,y,inset) {
  const plane=wall.plane+wall.outward*inset;
  return wall.key==='front'||wall.key==='back'?[along,y,plane]:[plane,y,along];
}

function wallBox(world,wall,min,max,bottom,top,inset,thickness,color,marker) {
  const along=(min+max)/2, length=max-min, height=top-bottom;
  const [x,y,z]=wallCoordinates(wall,along,(top+bottom)/2,inset);
  const side=wall.key==='left'||wall.key==='right';
  world.add('box','stone',x,y,z,side?thickness:length,height,side?length:thickness,color,marker,
    [0,0,0],{surface:height>1.4?3:0});
}

function curvePiece(world,wall,shape,inset,thickness,color,marker) {
  const geometry=new THREE.ExtrudeGeometry(shape,{depth:thickness,curveSegments:10,bevelEnabled:false});
  geometry.translate(0,0,-thickness/2);
  const material=new THREE.MeshStandardMaterial({color,roughness:.9});
  const mesh=new THREE.Mesh(geometry,material);
  mesh.castShadow=mesh.receiveShadow=true;
  mesh.position.set(...wallCoordinates(wall,0,0,inset));
  if(wall.key==='left'||wall.key==='right')mesh.rotation.y=-Math.PI/2;
  mesh.name='Room window arch';
  world.placeMesh(mesh,marker);
  world.dynamicResources.push(geometry,material);
}

function fillAboveArch(world,wall,opening,color,marker) {
  const {min,max,top,rise}=opening;
  const center=(min+max)/2,spring=top-rise;
  const shape=new THREE.Shape();
  shape.moveTo(min,spring);
  shape.absarc(center,spring,rise,Math.PI,0,true);
  shape.lineTo(max,top+TRIM);
  shape.lineTo(min,top+TRIM);
  shape.closePath();
  curvePiece(world,wall,shape,THICKNESS/2,THICKNESS,color,marker);
}

function openingTrim(world,wall,opening,palette,marker) {
  const {min,max,bottom,top,rise=0}=opening;
  const legTop=top-rise;
  for(const x of [min-TRIM,max])wallBox(world,wall,x,x+TRIM,bottom,legTop,-.024,.048,palette.trim,marker);
  if(opening.style!=='Entry') {
    wallBox(world,wall,min-.09,max+.09,bottom-.055,bottom,-.068,.16,palette.trim,marker);
  }
  if(!rise) {
    wallBox(world,wall,min-TRIM,max+TRIM,top,top+TRIM,-.024,.048,palette.trim,marker);
    return;
  }
  const center=(min+max)/2,outer=rise+TRIM;
  const shape=new THREE.Shape();
  shape.moveTo(center-outer,legTop);
  shape.absarc(center,legTop,outer,Math.PI,0,true);
  shape.lineTo(center+rise,legTop);
  shape.absarc(center,legTop,rise,0,Math.PI,false);
  shape.closePath();
  curvePiece(world,wall,shape,-.024,.048,palette.trim,marker);
}

function drawWall(world,wall,palette,marker,{frame,collide}) {
  const wide=wall.key==='front'||wall.key==='back';
  const edge=wall.length/2+(wide?THICKNESS:0);
  const color=wall.key==='back'?palette.accent:palette.wall;
  const cuts=wall.openings.map(opening=>opening.rise?{...opening,top:opening.top+TRIM}:opening);
  for(const span of panelSpans(-edge,edge,0,wall.height,cuts)) {
    wallBox(world,wall,span.min,span.max,span.bottom,span.top,THICKNESS/2,THICKNESS,color,marker);
  }

  const doorway=wall.openings.filter(opening=>opening.style==='Entry');
  for(const span of panelSpans(-edge,edge,0,.12,doorway.map(opening=>({...opening,top:.12})))) {
    wallBox(world,wall,span.min,span.max,.016,.13,-.022,.044,palette.trim,marker);
    if(collide) {
      const [x, ,z]=wallCoordinates(wall,(span.min+span.max)/2,0,THICKNESS/2);
      const length=span.max-span.min;
      world.block(x,z,wide?length:THICKNESS,wide?THICKNESS:length);
    }
  }

  for(const opening of wall.openings) {
    if(opening.rise)fillAboveArch(world,wall,opening,color,marker);
    if(frame||opening.style!=='Entry')openingTrim(world,wall,opening,palette,marker);
  }
}

function drawRoof(world,room,marker) {
  const {width,depth,height,palette,skylights}=room;
  for(const span of panelSpans(-width/2-THICKNESS,width/2+THICKNESS,-depth/2-THICKNESS,depth/2+THICKNESS,skylights)) {
    world.box((span.min+span.max)/2,height+THICKNESS/2,(span.bottom+span.top)/2,
      span.max-span.min,THICKNESS,span.top-span.bottom,palette.wall,'stone',marker);
  }
  for(const skylight of skylights) {
    const {min,max,bottom,top}=skylight, y=height-.018;
    for(const x of [min-TRIM/2,max+TRIM/2]) {
      world.box(x,y,(bottom+top)/2,TRIM,.036,top-bottom+2*TRIM,palette.trim,'stone',marker);
    }
    for(const z of [bottom-TRIM/2,top+TRIM/2]) {
      world.box((min+max)/2,y,z,max-min,.036,TRIM,palette.trim,'stone',marker);
    }
  }
}

/** Consumes the current world's stage lighting and ordinary Builder placement. */
export function drawParametricRoom(world,settings,{marker=null,roof=true,frame=true,collide=true}={}) {
  const room=roomGeometry(settings);
  const previous=world.placement;
  world.placement={slot:[0,0],facing:0,...previous,scale:1,oriented:true};
  try {
    const {width,depth,height,palette}=room;
    const material={wood:'wood',tile:'ground',stone:'stone'}[palette.floorMaterial];
    world.add('box',material,0,-.05,0,width+THICKNESS*2,.1,depth+THICKNESS*2,palette.floor,marker);
    for(const wall of Object.values(room.walls))drawWall(world,wall,palette,marker,{frame,collide});
    for(const x of [-1,1])for(const z of [-1,1]) {
      world.box(x*(width/2-.026),height/2,z*(depth/2-.026),.052,height,.052,palette.trim,'stone',marker);
    }
    if(roof)drawRoof(world,room,marker);
  } finally {
    world.placement=previous;
  }
  return room;
}

function drawSignboard(world,text,width,marker) {
  if(!text.trim())return;
  const canvas=document.createElement('canvas');
  canvas.width=768;canvas.height=132;
  const ink=canvas.getContext('2d');
  ink.fillStyle='#3a3430';ink.fillRect(0,0,canvas.width,canvas.height);
  ink.strokeStyle='#cba979';ink.lineWidth=3;ink.strokeRect(8,8,canvas.width-16,canvas.height-16);
  ink.fillStyle='#fff1d8';ink.textBaseline='middle';ink.textAlign='center';ink.font='700 54px Georgia, serif';
  ink.fillText(text,canvas.width/2,canvas.height/2,canvas.width-44);
  const texture=new THREE.CanvasTexture(canvas);
  texture.colorSpace=THREE.SRGBColorSpace;
  texture.anisotropy=4;
  const material=new THREE.MeshBasicMaterial({map:texture,toneMapped:false});
  const geometry=new THREE.PlaneGeometry(width,.24);
  const sign=new THREE.Mesh(geometry,material);
  sign.name='Stall signboard';
  sign.position.set(0,2.245,1.128);
  world.placeMesh(sign,marker);
  world.dynamicResources.push({dispose(){
    texture.dispose();geometry.dispose();material.dispose();canvas.width=canvas.height=1;
  }});
}

function drawStall(world,{width,awningColor,awningStripe,shutter,signboard},{marker,title,collide}) {
  const timber='#8a6453',end='#a67f61',cream='#e8d6ae';
  const box=(x,y,z,w,h,d,color,material='wood',rotation)=>world.box(x,y,z,w,h,d,color,material,marker,rotation);
  for(const x of [-(width-.18)/2,(width-.18)/2]) {
    box(x,1.22,.48,.18,2.44,.18,timber);
    box(x,1.22,-.73,.18,2.44,.18,timber);
  }
  box(0,1.15,-.76,width,.12,.16,end);
  box(0,.46,.36,width-.18,.92,.39,timber);
  box(0,.954,.49,width+.06,.092,.62,cream);
  box(0,2.31,.56,width-.22,.33,.17,timber);
  if(collide)world.block(0,.49,width+.06,.62);

  const panels=awningStripe?Math.max(5,Math.round(width/.35)|1):1;
  const panelWidth=(width+.38)/panels;
  for(let i=0;i<panels;i++) {
    const x=(i-(panels-1)/2)*panelWidth,color=i%2?cream:awningColor;
    box(x,2.48,.07,panelWidth,.068,2.1,color,'stone',[.18,0,0]);
    box(x,2.245,1.1,panelWidth,.16,.048,color,'stone');
  }
  const slats={Open:0,Half:4,Closed:8}[shutter];
  for(let i=0;i<slats;i++) {
    box(0,2.167-i*.154,.41,width-.32,.151,.07,i%2?end:timber);
  }
  drawSignboard(world,signboard||title||'',width-.26,marker);
}

export function drawParametricStall(world,settings,{marker=null,title,collide=true}={}) {
  const stall=stallParameters(settings);
  const previous=world.placement;
  world.placement=previous?{...previous,scale:1,oriented:true}:null;
  try {
    drawStall(world,stall,{marker,title,collide});
  } finally {
    world.placement=previous;
  }
  return stall;
}
