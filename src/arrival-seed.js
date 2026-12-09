import {authorshipSnapshot} from './account-state.js';
import {WORKSHOP_COPY} from './starter-data.js';
// Arrival owns the approved claim and data. Lane B owns registration; the same
// stored kit payload goes to its entry point unchanged, including on reload.
import {ROOMS,EDGES} from './data.js';
import {registerProjection,composeBuilderRoom} from './build-projection.js';
import {contentStore} from './content.js';
import {resolvePublicReference} from './public-references.js';
export function loadArrivalSeed(draft){
 const result=registerProjection(draft,{ownerId:draft.holderId});
 for(const key of Object.values(result.roomKeys)){
  let room=ROOMS[key];
  // Compose the claimed seed once through the Builder's published adapter.
  // Replay leaves the same recorded kit payload untouched. Later revisions
  // still branch and publish through Builder.
  if(room.templateSeedPieces&&!room.starterTemplateComposed){room=ROOMS[key]=composeBuilderRoom(room,room.templateSeedPieces);room.starterTemplateComposed=true;}
  room.arrivalSeed=true;
  // Heal legacy starter bylines on load without rewriting their claim receipt.
  if(room.author&&!room.author.isAgent)room.author={...room.author,...(!room.author.authorship?authorshipSnapshot({...room.author,profileId:undefined}):{}),profileId:draft.holderId};
  for(const block of room.blocks??[])if(block.author&&!block.author.isAgent)block.author={...block.author,...(!block.author.authorship?authorshipSnapshot({...block.author,profileId:undefined}):{}),profileId:draft.holderId};
  // Update only this old system guide sentence, not the stored claim or owner-authored words.
  if(room.id.endsWith('/workshop')){const legacy=WORKSHOP_COPY.account.replace('an unverified account with fixed conservative ceilings. A supplied age is given, not verified.','an unverified account with age unknown and fixed conservative ceilings.');room.blocks=(room.blocks??[]).map(b=>b.id==='account'&&b.body===legacy?{...b,body:WORKSHOP_COPY.account,reps:{...b.reps,...(b.reps?.text===legacy?{text:WORKSHOP_COPY.account}:{})}}:b);}
  room.includedReferences=[...room.kitPieces.filter(p=>p.ref?.thingId&&p.ref.placeId!==room.id).map(p=>structuredClone(p.ref)),...EDGES.filter(e=>e.from===key&&e.reference&&e.consent==='Source inclusion policy checked at use').map(e=>structuredClone(e.reference))];
 }
 for(const key of Object.values(result.roomKeys))contentStore.emit(key);
 return result;
}
export function starterReferences(room,lens){return (room.includedReferences??[]).map(ref=>resolvePublicReference(ref,lens));}
