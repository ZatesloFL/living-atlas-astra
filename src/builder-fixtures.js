import * as THREE from '../vendor/three/three.module.min.js';
import {hostedModelPlacement} from './builder-model-placement.js';
import {BUILDER_PIECES,isHostedSourceKind} from './builder-pieces.js';
import {authoredPiecePlacement,exhibitPlacement} from './kit-placement.js';
import {drawModel} from './world-models.js';
import {drawHostedModel} from './model-world.js';
import {readHostedPhotoPreview,sourceStateMessage,uploadedCopyLabel} from './source-media.js';
import {drawTemplateFixture} from './template-fixtures.js';
import {drawParametricStall} from './template-room-world.js';
import {resolveBuilderFixtures} from './builder-fixture-view.js';
export {builderFixtureCascadeNodes} from './builder-fixture-view.js';

const SIGN_BOARD = {width:1.15,height:.66,depth:.16,y:1.1};
const SIGN_TILE = {width:512,height:320,textWidth:448,textHeight:226};
const glyphs = new Intl.Segmenter(undefined,{granularity:'grapheme'});

function signLines(context,text,width,splitWords) {
  const lines=[];
  let line='';
  for (const word of text.split(/\s+/)) {
    const next=line ? line+' '+word : word;
    if(context.measureText(next).width<=width) {line=next;continue;}
    if(line) lines.push(line);
    line='';
    if(context.measureText(word).width<=width) {line=word;continue;}
    if(!splitWords) return null;
    for(const {segment} of glyphs.segment(word)) {
      if(line&&context.measureText(line+segment).width>width) {lines.push(line);line='';}
      line+=segment;
    }
  }
  return [...lines,line];
}

function paintSign(context,text,x,y) {
  const {width,height,textWidth,textHeight}=SIGN_TILE;
  context.fillStyle='#eee1c2';
  context.fillRect(x,y,width,height);
  context.strokeStyle='#9a8964';
  context.lineWidth=3;
  context.strokeRect(x+10,y+10,width-20,height-20);
  context.fillStyle='#253432';
  context.textAlign='center';
  context.textBaseline='middle';
  let lines,lineHeight,size;
  for(size=72;size>=8;size-=2) {
    context.font='700 '+size+'px system-ui, sans-serif';
    lines=signLines(context,text,textWidth,size<=24);
    lineHeight=size*1.13;
    if(lines&&lines.length*lineHeight<=textHeight) break;
  }
  const top=y+(height-(lines.length-1)*lineHeight)/2;
  lines.forEach((line,index)=>context.fillText(line,x+width/2,top+index*lineHeight,textWidth));
  return lines;
}

function queueSign(world,piece,block,marker) {
  const {width,height,depth,y}=SIGN_BOARD;
  const wording=piece.settings?.text?.trim()||
    (typeof block.body==='string'&&block.body!==BUILDER_PIECES.sign.label?block.body.trim():'')||block.title;
  if(!wording) return;
  const characters=Array.from(wording);
  const text=characters.length>240 ? characters.slice(0,239).join('')+'…' : wording;
  const z=depth/2+.004;
  const corners=[[-1,-1],[1,-1],[1,1],[-1,1]].map(([x,dy])=>
    world.transform(x*(width-.06)/2,y+dy*(height-.06)/2,z).toArray());
  (world.builderSigns??=[]).push({marker,text,corners,center:world.transform(0,y,z).toArray()});
}

export function flushBuilderSigns(world) {
  const signs=world.builderSigns;
  if(!signs?.length)return;
  const {width,height}=SIGN_TILE,columns=4,batchSize=32;
  for(let offset=0;offset<signs.length;offset+=batchSize) {
    const batch=signs.slice(offset,offset+batchSize);
    const canvas=document.createElement('canvas');
    canvas.width=Math.min(columns,batch.length)*width;
    canvas.height=Math.ceil(batch.length/columns)*height;
    const context=canvas.getContext('2d'),positions=[],uv=[],indices=[],faceIds=[],signFaces=[];
    for(const [i,{marker,text,corners,center}] of batch.entries()) {
      const x=i%columns*width,y=Math.floor(i/columns)*height;
      const lines=paintSign(context,text,x,y);
      const u0=(x+.5)/canvas.width,u1=(x+width-.5)/canvas.width;
      const v0=1-(y+height-.5)/canvas.height,v1=1-(y+.5)/canvas.height;
      const n=positions.length/3;
      positions.push(...corners.flat());
      uv.push(u0,v0,u1,v0,u1,v1,u0,v1);
      indices.push(n,n+1,n+2,n,n+2,n+3);
      faceIds.push(marker,marker);
      signFaces.push({id:marker,text,lines,center});
    }
    const texture=new THREE.CanvasTexture(canvas);
    texture.colorSpace=THREE.SRGBColorSpace;
    texture.anisotropy=4;
    const geometry=new THREE.BufferGeometry();
    geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
    geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
    geometry.setIndex(indices);
    const material=new THREE.MeshBasicMaterial({map:texture,toneMapped:false});
    const mesh=new THREE.Mesh(geometry,material);
    mesh.name='Builder sign faces';
    mesh.userData={faceIds,signFaces};
    world.scene.add(mesh);
    world.pickables.push(mesh);
    world.dynamicResources.push({dispose(){
      geometry.dispose();material.dispose();texture.dispose();canvas.width=canvas.height=1;
    }});
  }
  signs.length=0;
}

function hostedPhotoFrame(world,room,block,marker,status,{width=1.44,height=.99,y=1.53,z=.092}={}){
  const panel=document.createElement('canvas');
  panel.width=512;panel.height=352;
  const context=panel.getContext('2d');
  const texture=new THREE.CanvasTexture(panel);
  texture.colorSpace=THREE.SRGBColorSpace;
  const geometry=new THREE.PlaneGeometry(width,height);
  const material=new THREE.MeshBasicMaterial({map:texture,side:THREE.DoubleSide,toneMapped:false});
  const mesh=new THREE.Mesh(geometry,material);
  mesh.name='Hosted photo preview';
  mesh.position.set(0,y,z);
  world.placeMesh(mesh,marker);
  const controller=new AbortController();
  const {signal}=controller;
  world.dynamicResources.push({dispose(){
    controller.abort();texture.dispose();geometry.dispose();material.dispose();panel.width=panel.height=1;
  }});
  const background=()=>{context.fillStyle='#172a38';context.fillRect(0,0,panel.width,panel.height);};
  const message=(text,state)=>{
    background();context.textAlign='center';context.textBaseline='middle';context.font='600 24px system-ui';
    context.fillStyle='#e1ebed';context.fillText(text,panel.width/2,panel.height/2,panel.width-32);
    mesh.userData.sourceStatus=state;texture.needsUpdate=true;
  };
  message(status||'Loading sized photo preview…',status&&block.state!=='pending'?'unavailable':'loading');
  if(status)return;
  void (async()=>{
    try {
      const bytes=await readHostedPhotoPreview(block,room,world.lens,{signal});
      const bitmap=await createImageBitmap(bytes);
      try {
        signal.throwIfAborted();
        if(!bitmap.width||!bitmap.height||Math.max(bitmap.width,bitmap.height)>640)throw new Error('Unexpected photo preview size.');
        const fit=Math.min(panel.width/bitmap.width,panel.height/bitmap.height);
        const width=bitmap.width*fit,height=bitmap.height*fit;
        background();context.drawImage(bitmap,(panel.width-width)/2,(panel.height-height)/2,width,height);
        mesh.userData.sourceStatus='ready';texture.needsUpdate=true;
      } finally {bitmap.close();}
    } catch {
      if(!signal.aborted)message('Photo preview unavailable.','unavailable');
    }
  })();
}

function drawHostedFixture(world,room,piece,block,box,marker){
  const status=sourceStateMessage(block);
  const photo=piece.kind==='hosted-photo';
  box(0,.18,0,1.65,.36,.65,'#566b67');
  box(0,.75,0,.16,1.05,.24,'#6e7f79');
  box(0,1.53,0,1.53,1.08,.18,photo?'#ac987c':'#303c4a');
  world.block(0,0,1.65,.65);
  if(photo)hostedPhotoFrame(world,room,block,marker,status);
  else if(!status)world.add('diamond','blue',0,1.53,.13,.18,.18,.045,'#4cacc9',marker,[0,0,Math.PI/2]);
  const title=world.transform(0,2.22,0);
  const label=status?BUILDER_PIECES[piece.kind].label:block.title??block.body;
  const backing=status||(photo?uploadedCopyLabel(block.source):'Open hosted player');
  world.label(label,backing,title.x,title.y,title.z,marker,2.3,'#b2d4cf');
}

/** drawFrosted runs in the resolved fixture transform and receives no content block. */
export function drawBuilderFixtures(world,room,roomKey,blocks,{cascade,drawFrosted}={}){
  const parent=world.placement;
  for(const {piece,pose,block,authored,node,display} of resolveBuilderFixtures(room,blocks,{cascade})){
    if(piece.kind==='interior-shell'&&world.builderView?.structures&&world.builderView.roomKey===roomKey)continue;
    const model=piece.kind==='hosted-model';
    const frosted=display.state==='frosted';
    if(pose){
      const [x,y,z]=pose.position;
      world.placement={...parent,scale:1,style:null,oriented:true,slot:[x,z],elevation:y,facing:pose.yaw};
    }else if(model)world.placement=hostedModelPlacement(parent,piece);
    else if(frosted)world.placement=exhibitPlacement(parent,piece);
    else world.placement=authoredPiecePlacement(parent,piece,block,world.lens);
    if(frosted){
      world.placement.style=null;
      const original=authored?.ref;
      const ref=original?.placeId&&original.thingId?{placeId:original.placeId,thingId:original.thingId}:node.ref;
      try {
        drawFrosted?.(world,{id:node.id,ref,viewingPlaceId:room.id,display,size:pose?.size??null,mount:pose?.mount??null});
      } finally {world.placement=parent;}
      continue;
    }
    const hosted=isHostedSourceKind(piece.kind);
    const marker='exhibit:'+roomKey+':'+(hosted&&world.builderView?.editing?piece.id:block.id);
    if(pose){
      drawTemplateFixture(world,room,{...piece,settings:authored.settings,size:pose.size,mount:pose.mount},block,marker,{photoFrame:hostedPhotoFrame});
      world.placement=parent;
      continue;
    }
    const box=(x,y,z,width,height,depth,color,material='stone')=>
      world.box(x,y,z,width,height,depth,color,material,marker);
    if(piece.kind==='stall'){
      drawParametricStall(world,piece.settings,{marker,title:block.title});
      world.placement=parent;
      continue;
    }
    if(piece.kind==='hosted-page' || !hosted){
      if(drawTemplateFixture(world,room,piece,block,marker,{photoFrame:hostedPhotoFrame})){
        world.placement=parent;
        continue;
      }
    }
    if(hosted){
      world.placement.style=null;
      if(model)drawHostedModel(world,room,piece,block,marker);
      else drawHostedFixture(world,room,piece,block,box,marker);
      world.placement=parent;
      continue;
    }
    switch(piece.kind){
      case 'bench':
        box(0,.56,0,1.8,.16,.55,'#bca984','wood');
        box(-.68,.25,0,.16,.5,.45,'#566b67');
        box(.68,.25,0,.16,.5,.45,'#566b67');
        world.block(0,0,1.8,.55);
        break;
      case 'sign':
        // Furnishing size follows its own scale. A magnified Place shell
        // moves the anchor without turning a reading sign into a billboard.
        if(!world.hall)world.placement.scale/=Math.max(1,room.layout.scale??1);
        box(0,SIGN_BOARD.y/2,0,.14,SIGN_BOARD.y,.14,'#54666c');
        box(0,SIGN_BOARD.y,0,SIGN_BOARD.width,SIGN_BOARD.height,SIGN_BOARD.depth,'#c6b48a','wood');
        queueSign(world,piece,block,marker);
        break;
      case 'lantern':
        box(0,.62,0,.11,1.24,.11,'#46616c','metal');
        box(0,1.38,0,.3,.25,.3,'#efc683','amber');
        box(0,1.54,0,.36,.09,.36,'#59686e');
        break;
      case 'plant':
        box(0,.19,0,.65,.38,.65,'#75877e');
        world.add('orb','leaf',0,.73,0,.45,.65,.45,'#7eb499',marker);
        world.add('orb','leaf',-.23,.53,0,.31,.33,.29,'#50977d',marker);
        world.add('orb','leaf',.26,.6,.03,.3,.44,.3,'#65a488',marker);
        break;
      case 'interior-shell':
        box(0,1.1,-1.85,4,.18,.12,'#647d7a');
        box(-2,1,0,.14,2,3.8,'#647d7a');
        box(2,1,0,.14,2,3.8,'#647d7a');
        break;
      default:
        drawModel(world,BUILDER_PIECES[piece.kind]?.model??'plinth',marker);
    }
    const title=world.transform(0,1.85,0);
    world.label(block.title,(piece.kind==='sign'?null:piece.settings?.text)||'READ THING',title.x,title.y,title.z,marker,2.3,'#b2d4cf');
    world.placement=parent;
  }
}
