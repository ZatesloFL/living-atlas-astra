import {scores} from './scores.js';
// Arrival consumes lane B's configurations and materializers. No second room,
// fixture renderer, anchor solver or publication implementation lives here.
import {TEMPLATE_PRESETS} from './template-presets.js';
import {makeBuilderPiece} from './builder-pieces.js';
import {materializeTemplateRoom} from './builder-template-structure.js';
export const STARTER_TEMPLATES=Object.values(TEMPLATE_PRESETS).map(p=>({id:'template-'+p.id,preset:p.id,posture:p.posture,title:p.title}));
export function addStarterTemplate(draft,start){
 const selected=STARTER_TEMPLATES.find(p=>p.id===start);if(!selected)return draft;
 const preset=TEMPLATE_PRESETS[selected.preset],root=draft.projection.rootPlaceId,home=draft.projection.rooms.find(r=>r.placeId===root),homeChange=draft.changes.find(c=>c.kind==='Place'&&c.ref.placeId===root);
 if(preset.kind==='stall'){
  homeChange.fields.templateSeedPieces=[makeBuilderPiece('stall',{placeId:root,id:'starter-stall',position:[-2.5,0,-2.5],settings:preset.settings})];
  homeChange.fields.starterTemplate={id:preset.id,posture:preset.posture};return draft;
 }
 const piece=makeBuilderPiece('template-room',{placeId:root,id:'starter-'+preset.id,position:[0,0,-2.5],settings:{...preset.room,title:preset.title,templateId:preset.id}});
 piece.block={id:piece.id,title:preset.title,type:'text',importance:'core',body:preset.title+' · '+preset.posture+' starting Room.',content:scores(),sources:[]};
 const parent={...homeChange.fields,id:root,layout:home.layout},plan=materializeTemplateRoom(parent,piece,{visibility:'hidden'});
 const place=plan.changes.find(c=>c.kind==='Place'),path=plan.changes.find(c=>c.kind==='Path');
 place.fields={...place.fields,address:'local/'+plan.room.placeId,permissions:{substance:'open',style:'open',embed:'none'},starterTemplate:{id:preset.id,posture:preset.posture}};
 draft.projection.rooms.push(plan.room);home.pathIds.push(path.ref.pathId);
 draft.changes.push(...plan.changes.map(change=>({...change,provenanceRef:homeChange.provenanceRef})));
 return draft;
}
