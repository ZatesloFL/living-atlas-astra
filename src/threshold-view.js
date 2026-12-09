import {ROOMS} from './data.js';
import {DIMENSIONS,AXES,scoreText} from './scores.js';
import {standingState,targetRef,readingsFor,declarationSnapshot} from './standing-records.js';
import {visibilityOf,permission} from './permissions.js';
import {viewRoom,versionLabel} from './audience.js';
import {roomVisible} from './rules.js';
import {selectContent} from './content.js';
import {sourcedRoom} from './source-catalog.js';
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function declarationGaps(declared,measured){
 if(!measured)return [];
 return DIMENSIONS.flatMap(([key,label])=>AXES.filter(axis=>Number.isFinite(measured[key]?.[axis])&&Number.isFinite(declared[key]?.[axis])&&measured[key][axis]!==declared[key][axis]).map(axis=>`${label} ${axis}: declared ${declared[key][axis]}, measured ${measured[key][axis]}`));
}
export function amberTag(declared,measured){
 const gaps=declarationGaps(declared,measured);
 return gaps.length?`<span class="amber-tag" role="note" title="${esc(gaps.join('; '))}">Declaration gap</span>`:'';
}
export function thresholdHTML(original,lens){
 if(!original||!roomVisible(Object.keys(ROOMS).find(key=>ROOMS[key].id===original.id),lens)||!permission(original,lens).canLook)return '';
 const room=sourcedRoom(viewRoom(original,lens),lens),state=standingState(lens),ref=targetRef(room),scope={publishedOnly:visibilityOf(room,lens)==='public'};
 const declared=declarationSnapshot(state,ref,room,room,scope).scores,reading=readingsFor(state,ref,scope),tag=amberTag(declared,reading.steward),version=versionLabel(room,lens);
 const held=selectContent(room,lens).blocks.some(b=>b.frosted);
 return `<section class="threshold" aria-label="Threshold"><h3>At this door</h3>${version?`<p>${esc(version)}</p>`:''}<p>Owner’s declaration · ${DIMENSIONS.map(([k,label])=>esc(label+': '+scoreText(declared[k]))).join(' · ')}</p>${tag||`<p class="threshold-gap">${reading.steward?'No declared-versus-measured gap on file.':'Steward reading: unmeasured. No measured comparison is on file.'}</p>`}${held?'<p class="threshold-soft">Some Things inside are held back by your Lens. You can ask to peek at a soft hold; only your view changes.</p>':''}</section>`;
}
