import {DIMENSIONS} from './scores.js';
import {rating} from './admission.js';
// Holder-private display choices. These never enter a Place ledger, presence,
// helper context, owner inbox or analytics event. Hard policy is checked first.
export function revealSubject(room,block){
 const fixture=room.builderFixtures?.find(p=>p.block===block.id),ref=fixture&&room.kitPieces?.find(p=>p.id===fixture.id)?.ref;
 return JSON.stringify([ref?.placeId??room.id,ref?.thingId??block.id]);
}
export function revealBasis(room,block,lens={}){
 // Exact equality rather than a lossy hash: any authored content or declaration
 // change retires the choice. Geometry/style changes alone do not widen it.
 return JSON.stringify([DIMENSIONS.map(([k])=>rating(block,k,room,lens)),block.recordVersionId??null,block.content,block.measured,block.admission,block.body,block.reps,block.sources,block.source,block.exhibit]);
}
export function revealChoice(room,block,scope,lens={}){
 if(!['once','room','always'].includes(scope))throw new Error('Choose Peek once, Show in this room, or Always show this Thing.');
 return {subject:revealSubject(room,block),place:scope==='always'?'*':lens.viewingPlaceId??room.id,basis:revealBasis(room,block,lens),scope};
}
export function isRevealed(room,block,lens){
 const key=revealSubject(room,block),basis=revealBasis(room,block,lens);
 return [...lens.lensReveals??[],...lens.onceReveals??[]].some(choice=>choice.subject===key&&(choice.place==='*'||choice.place===(lens.viewingPlaceId??room.id))&&choice.basis===basis);
}
export function privateReveals(value){return Array.isArray(value)?value.filter(c=>typeof c?.subject==='string'&&typeof c.place==='string'&&typeof c.basis==='string'&&['room','always'].includes(c.scope)).slice(-100):[];}
