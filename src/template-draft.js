import {resolveTemplateLayout,snapTemplateAnchor} from './template-anchors.js';
import {roomGeometry} from './template-room.js';
import {TEMPLATE_PIECES,templatePieceBounds,templatePieceMount} from './template-pieces.js';

const fileShapes={'hosted-photo':'framed-print','hosted-page':'page-card'};

export function templateSpec(piece) {
  const kind=fileShapes[piece.kind]??piece.kind;
  const definition=TEMPLATE_PIECES[kind];
  if(!definition||definition.recordKind==='Path')return null;
  return {id:piece.id,kind,anchor:piece.anchor,posture:definition.posture,
    dimensions:templatePieceBounds(kind,piece.settings),mount:templatePieceMount(kind,piece.settings)};
}

export const templateFoundation = room=>room?.layout?.interior?.templateRoom??null;

export function templateLayout(room,pieces,{allows}={}) {
  const parameters=templateFoundation(room);
  if(!parameters)return {placements:[],overflow:[],conflicts:[],adjustments:[]};
  return resolveTemplateLayout(roomGeometry(parameters),pieces.filter(piece=>piece.anchor).map(templateSpec).filter(Boolean),{allows});
}

export function posedTemplatePieces(room,pieces,options) {
  const layout=templateLayout(room,pieces,options);
  const mounts=new Map(layout.placements.map(placement=>[placement.id,placement]));
  return {layout,pieces:pieces.map(piece=>{
    if(!piece.anchor)return piece;
    const pose=mounts.get(piece.id);
    if(!pose)return {...piece,unplaced:true,transform:{position:[0,0,0],yaw:0,scale:1}};
    return {...piece,transform:{position:pose.position,yaw:pose.yaw,scale:1},size:pose.size,
      ...(pose.mount?{mount:pose.mount}:{})};
  })};
}

export function snapDraftPiece(room,pieces,piece,point,{wall,hostId,tier,yaw}={}) {
  const parameters=templateFoundation(room),spec=templateSpec(piece);
  if(!parameters||!spec)return null;
  const geometry=roomGeometry(parameters);
  const hosts=pieces.map(templateSpec).filter(candidate=>candidate?.mount&&candidate.id!==piece.id);
  const {placements}=templateLayout(room,pieces.filter(candidate=>candidate.id!==piece.id));
  if(spec.posture==='surface'&&!hostId) {
    const compatible=hosts.filter(host=>host.mount.kind!=='pinboard'||['page-card','framed-print'].includes(spec.kind));
    const nearest=placements.filter(pose=>compatible.some(host=>host.id===pose.id)).toSorted((a,b)=>
      Math.hypot(a.position[0]-point[0],a.position[2]-point[2])-Math.hypot(b.position[0]-point[0],b.position[2]-point[2]))[0];
    if(!nearest)throw new Error('Place a Surface, Shelf System or Pinboard before setting down this file.');
    hostId=nearest.id;
  }
  const height=spec.posture==='wall'&&point[1]===0?1.18:point[1];
  return snapTemplateAnchor(geometry,spec,{point:[point[0],height,point[2]],wall,hostId,tier,yaw},placements);
}

export function templateNotices(layout) {
  return [
    ...(layout.conflicts.length?['Some pieces need more room. Check their placement before publishing.']:[]),
    ...(layout.adjustments.length?['The layout adjusted pieces to keep space clear.']:[]),
    ...(layout.overflow.length?[layout.overflow.every(item=>item.inboxId)?
      'The shelf is full. The extra items are in the Inbox Crate.':
      'The shelf is full. Extra items are held in the Inbox until the crate is available.']:[]),
  ];
}
