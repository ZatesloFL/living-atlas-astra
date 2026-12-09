import * as THREE from '../vendor/three/three.module.min.js';
import {ROOMS} from './data.js';
import {selectContent,blockAccess} from './content.js';
import {hallExit} from './interior-space.js';
import {exhibitPlacement} from './kit-placement.js';
import {BOYCOTT_HALL_FINISH,drawBoycottHallDetails} from './boycott-hall-world.js';
import {drawParametricRoom} from './template-room-world.js';
import {drawTemplatePathFrame} from './template-fixtures.js';
import {templateRoomExteriorPlacement} from './template-room.js';

function roomFrame(w,interior,placement,marker) {
 const old=w.placement;
 w.placement={...placement,scale:1,oriented:true};
 drawTemplatePathFrame(w,marker,interior.entryFrame);
 w.placement=old;
}

function roomFrontage(w,room,id,{edit,draft}) {
 const h=room.layout.interior,f=h.frontage,t=h.templateRoom;
 const {door,facing}=f;
 const marker=edit&&room.builderStructure?'builder:'+room.builderStructure.pieceId:id;
 const old=w.placement;
 w.placement=templateRoomExteriorPlacement(f,t);
 drawParametricRoom(w,t,{marker,frame:false,roof:!edit});
 w.placement=old;
 roomFrame(w,h,{slot:door,facing},marker);
 w.placement={slot:door,facing,scale:1,oriented:true};
 w.block(0,0,1,.1);
 w.placement=old;
 w.label(room.title,draft?'Draft · Room':'Enter · Room',door[0],Math.min(f.height+.12,3.65),door[1],marker,2.2);
}

export function drawFrontage(w,room,id,{edit=false,draft=false}={}){
 const h=room.layout.interior,f=h.frontage,authored=room.builderStructure;
 if(h.templateRoom)return roomFrontage(w,room,id,{edit,draft});
 const marker=edit&&authored?'builder:'+authored.pieceId:id;
 const previous=w.placement;
 w.placement={slot:f.door,facing:f.facing??0,scale:1,oriented:!!authored};
 const half=f.width/2,opening=authored?Math.min(3.4,f.width*.66):3.4,side=(f.width-opening)/2;
 const y=n=>n*f.height/4.4;
 for(const dx of [-1,1]){
  w.box(dx*(opening/2+side/2),y(2),0,side,y(4),.35,'#a6b2a3','stone',marker);
  w.block(dx*(opening/2+side/2),0,side,.35);
  w.box(dx*half,y(2),-f.depth/2,.25,y(4),f.depth,'#667e77','stone','wall');
  w.block(dx*half,-f.depth/2,.25,f.depth);
 }
 w.box(0,y(3.95),0,f.width,y(.9),.4,'#c8ba94','stone',marker);
 w.box(0,f.height,-f.depth/2,f.width+.3,.18,f.depth+.4,'#627970');
 w.box(0,y(2),-f.depth,f.width,y(4),.3,'#667e77','stone','wall');w.block(0,-f.depth,f.width,.3);
 w.floor(0,1.1,4.4,2.4,'#8d9c8c');w.block(0,0,opening,.2);
 if(authored){
  const height=ROOMS[h.parent]?.layout.interior?.height??8;
  // The veil is animated; its clearance boundary still belongs to the Place.
  const corners=[[-opening/2,0,.08],[opening/2,height,.08],[-opening/2,0,-.08],[opening/2,height,-.08]];
  w.solids.push(new THREE.Box3().setFromPoints(corners.map(point=>w.transform(...point))));
  if(edit)w.box(0,y(1.68),0,opening-.12,y(3.28),.018,'#78a6ab','glass',marker);
 }
 const title=room.layout.sign?.[0]??room.title,point=w.transform(0,y(4.7),0);
 const nameplate=authored&&w.transform(0,y(2.55),.25);
 w.placement=previous;
 if(authored){
  const header=point.clone();header.y=y(3.95);
  header.x+=Math.sin(f.facing)*.22;header.z+=Math.cos(f.facing)*.22;
  sign(w,{title,sub:draft?'DRAFT':'EXHIBIT HALL',position:header.toArray(),facing:f.facing,width:Math.min(3.8,f.width-.4),height:y(.65),id:marker});
  w.label(title,draft?'Draft · Exhibit hall':'Enter · Exhibit hall',nameplate.x,nameplate.y,nameplate.z,marker);
  if(!edit)w.portalSurfaces.push({id:h.edge,x:f.door[0],z:f.door[1],rotation:f.facing,tint:'#cfbd83',opacity:.42});
 }else w.label(title,'ENTER · EXHIBITION HALL',point.x,point.y,point.z,id);
}
export function drawHall(w,id,{roof=true}={}){
 const room=ROOMS[id],h=room.layout.interior,W=h.width,D=h.depth,H=h.height;
 if(h.templateRoom){
  drawParametricRoom(w,h.templateRoom,{roof,frame:false});
  const shadow=w.sun.shadow.camera;
  Object.assign(shadow,{left:-W,right:W,top:D,bottom:-D});
  const exit=hallExit(id);w.edgeObjects.push({...exit,result:w.gate(exit)});
  roomFrame(w,h,{slot:[h.exit[0],D/2-.06],facing:Math.PI},'edge:'+exit.id);
  w.label('Back to '+ROOMS[h.parent].title,'Exit',h.exit[0],2.32,D/2-.18,'edge:'+exit.id,1.65);
  return;
 }
 const boycott=id==='boycott'&&h.scene==='hall:boycott',finish=boycott?BOYCOTT_HALL_FINISH:null;
 w.scene.background=new THREE.Color(finish?.background??'#5b6d68');w.scene.fog=null;
 w.sun.position.set(-3,H-.7,6);w.sun.intensity=1.4;w.sun.shadow.camera.left=-W;w.sun.shadow.camera.right=W;w.sun.shadow.camera.top=D;w.sun.shadow.camera.bottom=-D;
 if(finish)w.sun.color.set(finish.sun);
 const ambient=w.scene.children.find(o=>o.isHemisphereLight);ambient.intensity=1.7;ambient.color.set(finish?.sky??'#e1e6db');ambient.groundColor.set(finish?.ground??'#b2bcae');
 w.floor(0,0,W,D,finish?.floor??'#b1ac93');
 // Solid enclosure. Collision and ray occlusion use the same wall positions.
 for(const x of [-W/2,W/2]){w.box(x,H/2,0,.3,H,D,finish?.wall??'#73877d','stone','wall');w.block(x,0,.3,D);w.box(x+Math.sign(-x)*.17,.55,0,.08,1.1,D,finish?.skirting??'#b4a27e');}
 for(const z of [-D/2,D/2]){w.box(0,H/2,z,W,H,.3,finish?.wall??'#73877d','stone','wall');w.block(0,z,W,.3);}
 if(roof)w.box(0,H,0,W+.3,.2,D+.3,finish?.ceiling??'#93aaa4');
 for(const p of h.partitions){w.box(p.position[0],1.9,p.position[1],p.size[0],3.8,p.size[1],finish?.partition??'#8e9e8c','stone','wall');w.block(...p.position,...p.size);}
 if(boycott){
  drawBoycottHallDetails(w,h);
  sign(w,{title:room.title,sub:'TALLAHASSEE',position:[0,3.27,-1.7],facing:0,width:4.9,height:.86,id,finish:'boycott'});
 }else{
  // A continuous aisle and two broad cross aisles with clear floor circulation.
  w.floor(0,0,5.5,D-.6,'#bdb69c');for(const z of [5.4,-3.8])w.floor(0,z,W-.7,2.6,'#b8b297');
  for(const z of [-8,-2,4,9]){w.box(0,H-.18,z,3,.07,.12,'#efdfb2','stone');for(const x of [-5,5])w.box(x,H-.12,z,.1,.08,2.4,'#c5b58c');}
 }
 const exit=hallExit(id);w.edgeObjects.push({...exit,result:w.gate(exit)});
 w.box(0,1.5,D/2-.2,2.7,3,.12,'#304b4c','stone','edge:'+exit.id);
 for(const x of [-1.5,1.5])w.box(x,1.7,D/2-.27,.16,3.4,.18,'#c7b793');
 w.box(0,3.35,D/2-.27,3.16,.16,.18,'#c7b793');
 sign(w,{title:room.builderStructure?'Back to '+ROOMS[h.parent].title:'Return to the Quarter',sub:'EXIT · DOOR CROSSING',position:[0,2.65,D/2-.31],facing:Math.PI,width:2.4,height:.65,id:'edge:'+exit.id});
 sign(w,{title:room.layout.sign?.[0]??room.title,sub:'EXHIBITION HALL',position:[0,4,D/2-.2],facing:Math.PI,width:5,height:.7,id});
}
export function hallLabels(w,room,id,layout,{unfiltered,allowed}){
 const blocks=(unfiltered?room.blocks:selectContent(room,w.lens).blocks.filter(b=>!blockAccess(b,room,w.lens).hidden))
  .filter(b=>b.exhibit&&(!allowed||allowed.has(b.id)));
 const bays=new Map(room.layout.interior.bays.map(bay=>[bay.block,bay]));
 for(const p of layout.components??[]){
  const b=blocks.find(block=>block.id===p.block);if(!b)continue;
  const bay=bays.get(b.id);
  if(!bay&&!room.builderStructure)continue;
  const title=b.title??b.exhibit.settings.title;
  const editorial=id==='boycott'&&b.exhibitEditorial===true;
  // Keep the complete title in portrait from the bay's authored approach.
  const width=editorial&&bay?Math.min(4.35,.5*Math.hypot(bay.label[0]-bay.approach[0],bay.label[2]-bay.approach[1])):3.2;
  const tag={title,sub:editorial?'READ THE PASSAGE':'SAMPLE · ARCHIVE NOT SYNCED',width,height:editorial?.84:.78,
   id:'exhibit:'+id+':'+b.id,...(editorial?{finish:'boycott'}:{})};
  if(bay){sign(w,{...tag,position:bay.label,facing:bay.facing});continue;}
  const {slot:[x,z],elevation,facing}=exhibitPlacement(layout,p);
  const y=Math.min(room.layout.interior.height-.55,elevation+3.25);
  sign(w,{...tag,position:[x,y,z],facing});
 }
}
function sign(w,s){
 w.hallSigns??=[];w.hallSigns.push(s);
 w.box(...s.position,s.width+.08,s.height+.08,.06,s.finish==='boycott'?'#ad9470':'#dfcfaa','stone',s.id,[0,s.facing,0]);
}
export function flushHallSigns(w){
 const signs=w.hallSigns;if(!signs?.length)return;
 const columns=2,rows=2**Math.ceil(Math.log2(Math.ceil(signs.length/columns))),canvas=document.createElement('canvas');canvas.width=columns*768;canvas.height=rows*192;const c=canvas.getContext('2d'),positions=[],uv=[],indices=[],ids=[];
 for(const [i,s] of signs.entries()){
  const x=i%columns*768,y=Math.floor(i/columns)*192,editorial=s.finish==='boycott';
  c.fillStyle=editorial?'#182f30':'#243e43';c.fillRect(x,y,768,192);
  if(editorial){c.fillStyle='#b98b54';c.fillRect(x,y,8,192);}
  c.fillStyle=editorial?'#fff4dc':'#f3e5ca';c.font=editorial?'700 49px Georgia':'600 39px Georgia';
  const lines=[];let line='';for(const word of s.title.split(' ')){if(c.measureText(line+' '+word).width>710&&line){lines.push(line);line=word;}else line+=(line?' ':'')+word;}
  lines.push(line);lines.slice(0,2).forEach((t,j)=>c.fillText(t,x+28,y+(editorial?61:55)+j*(editorial?50:44),710));
  c.fillStyle=editorial?'#efc590':'#c0d4c8';c.font=editorial?'600 24px system-ui':'23px sans-serif';c.fillText(s.sub,x+28,y+162,710);
  const n=positions.length/3,u=(i%columns)/columns,v=Math.floor(i/columns)/rows;
  for(const [a,b] of [[-.5,-.5],[.5,-.5],[.5,.5],[-.5,.5]]){const p=new THREE.Vector3(a*s.width,b*s.height,.035).applyAxisAngle(new THREE.Vector3(0,1,0),s.facing).add(new THREE.Vector3(...s.position));positions.push(...p.toArray());}
  uv.push(u,1-v-1/rows,u+1/columns,1-v-1/rows,u+1/columns,1-v,u,1-v);indices.push(n,n+1,n+2,n,n+2,n+3);ids.push(s.id,s.id);
 }
 const texture=new THREE.CanvasTexture(canvas);texture.colorSpace=THREE.SRGBColorSpace;texture.anisotropy=4;
 const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));geometry.setIndex(indices);geometry.computeVertexNormals();
 const material=new THREE.MeshBasicMaterial({map:texture,toneMapped:false}),mesh=new THREE.Mesh(geometry,material);mesh.name='Interior wall labels';mesh.userData.faceIds=ids;w.scene.add(mesh);w.pickables.push(mesh);w.dynamicResources.push(texture,geometry,material);
}
