import {exhibitSpace} from './interior-kit.js';
import {exhibitPlacement} from './kit-placement.js';
import {roomGeometry,roomParameters} from './template-room.js';
import {scores} from './scores.js';
import {makeBuilderPiece} from './builder-pieces.js';
import {TEMPLATE_PRESETS} from './template-presets.js';

export function templateRoomIdentity(parentId,pieceId) {
  const placeId=parentId+'/room-'+pieceId;
  return {placeId,pathId:placeId+'/door'};
}

export function materializeTemplateRoom(parent,piece,{visibility}) {
  const {placeId,pathId}=templateRoomIdentity(parent.id,piece.id);
  const templateRoom=roomParameters(piece.settings);
  const {width,depth,height}=roomGeometry(templateRoom);
  const entryX=templateRoom.entryOffset;
  const [x,,z]=piece.transform.position;
  const {slot:door,facing}=exhibitPlacement(exhibitSpace(parent),{position:[x,z],facing:piece.transform.yaw});
  const front=distance=>[door[0]+Math.sin(facing)*distance,door[1]+Math.cos(facing)*distance];
  const frontage={door,facing,width,height,depth,arrival:front(1.45),outside:front(2.5)};
  const scene='hall:template-'+placeId.toLowerCase().replace(/[-_/]/g,value=>({'-':'-d','_':'-u','/':'-s'})[value]);
  const entrance={position:[entryX,depth/2-.95],facing:0};
  const interior={kind:'exhibit-hall',scene,parent:parent.id,edge:pathId,width,depth,height,frontage,
    arrival:entrance,exit:[entryX,depth/2-.17],bays:[],partitions:[],templateRoom,
    entryFrame:{title:piece.block.title,archetype:piece.settings.entryArchetype,colour:piece.settings.entryColour,
      nameplate:piece.settings.entryNameplate,state:piece.settings.entryState}};
  const layout={kind:'template-room',scene:parent.layout.interior?.scene??parent.layout.scene,
    slot:door,facing,scale:1,approach:frontage.arrival,interior,arrivals:{inside:entrance,
      door:{position:frontage.arrival,facing},outside:{position:frontage.outside,facing}}};
  const title=piece.block.title,body=piece.block.body||title;
  const ref={placeId};
  const fields={title,district:parent.district??'makers',visibility,
    ...(parent.author?{author:structuredClone(parent.author)}:{}),
    content:structuredClone(piece.block.content),presentation:{lighting:templateRoom.lighting},
    standing:{declarationRef:null,measurementRecordsRef:{kind:'atlas-measurements-v1',subject:ref},
      declarationRecordReadingRef:{kind:'atlas-declaration-reading-v1',subject:ref}},
    admission:{mode:'filtered',minimum:scores()},substance:{summary:body,body,claims:[]},
    blocks:[],sources:[]};
  const preset=TEMPLATE_PRESETS[piece.settings.templateId];
  if(preset?.kind==='template-room') {
    fields.templateSeedPieces=preset.pieces.map(definition=>{
      const seed=makeBuilderPiece(definition.kind,{placeId,id:definition.id,settings:definition.settings});
      delete seed.transform;
      return {...seed,anchor:structuredClone(definition.anchor)};
    });
    fields.templateFeatureSlots=structuredClone(preset.anchors);
    fields.templateRoutePlan=structuredClone(preset.routes);
  }
  const fieldsPath={from:parent.id,to:placeId,type:'door',position:door,before:frontage.arrival,contextPriority:-1,
    ...(Math.abs(Math.sin(facing))>Math.abs(Math.cos(facing))?{axis:'x'}:{})};
  return {pieceId:piece.id,room:{placeId,parentPlaceId:parent.id,layout,pathIds:[],pieces:[],behaviors:[]},changes:[
    {op:'create',kind:'Place',ref,fields,provenanceRef:null},
    {op:'create',kind:'Path',ref:{pathId},fields:fieldsPath,provenanceRef:null},
  ]};
}

export function validateTemplateInterior(interior) {
  const {width,depth,height,entry}=roomGeometry(interior.templateRoom);
  const validPoint=point=>Array.isArray(point)&&point.length===2&&point.every(Number.isFinite);
  if(!/^hall:template-[a-z0-9-]+$/.test(interior.scene)||interior.kind!=='exhibit-hall'||
      interior.width!==width||interior.depth!==depth||interior.height!==height||
      interior.frontage?.width!==width||interior.frontage?.depth!==depth||interior.frontage?.height!==height||
      !validPoint(interior.frontage.door)||!validPoint(interior.frontage.outside)||!validPoint(interior.frontage.arrival)||
      !Number.isFinite(interior.frontage.facing)||!validPoint(interior.arrival?.position)||!validPoint(interior.exit)||
      !Number.isFinite(interior.arrival.facing)||interior.arrival.position[0]!==entry.offset||interior.exit[0]!==entry.offset||
      !Array.isArray(interior.bays)||!Array.isArray(interior.partitions)) {
    throw new Error('The Room needs its own clear entrance and landing.');
  }
  return interior;
}
