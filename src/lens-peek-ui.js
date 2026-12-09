import {ROOMS} from './data.js';
import {viewRoom} from './audience.js';
import {sourcedRoom} from './source-catalog.js';
import {roomVisible} from './rules.js';
import {contentCascade,contentStore} from './content.js';
import {revealChoice,revealBasis} from './lens-reveals.js';
import {blockHTML,bindBlocks,esc} from './block-renderer.js';
import {readingDialog} from './access-ui.js';
export function openLensPeek({roomKey,blockId,viewingPlaceId=roomKey,lens,profiles,changed}){
 const holder=lens().profileId;
 const subject=()=>{
  const viewingKey=Object.keys(ROOMS).find(k=>ROOMS[k].id===viewingPlaceId)??viewingPlaceId,current={...lens(),viewingPlaceId:ROOMS[viewingKey]?.id};
  if(current.profileId!==holder||current.preview||!ROOMS[viewingKey]||!roomVisible(viewingKey,current)||!ROOMS[roomKey]||!roomVisible(roomKey,current))return null;
  // A visible private doorstep is not permission to read a placed reference.
  // Recheck the viewing Place's whole containment chain before its payload.
  if(contentCascade(viewRoom(ROOMS[viewingKey],current),current,[]).placeState.state==='absent')return null;
  const room=sourcedRoom(viewRoom(ROOMS[roomKey],current),current),blocks=contentStore.blocks(roomKey,room.blocks),block=blocks.find(b=>b.id===blockId);
  if(!block||contentCascade(room,current,blocks).state(blockId).state==='absent')return null;
  return {room,block,current};
 };
 const initial=subject();if(!initial)return false;
 const basis=revealBasis(initial.room,initial.block,initial.current),ui=readingDialog();let timer;
 const close=ui.close.bind(ui);ui.close=()=>{clearInterval(timer);ui.content.replaceChildren();close();ui.destroy();};
 ui.open('lens-peek','Your Lens','Held back by your Lens');
 ui.content.innerHTML='<p>Only your view changes. The owner is not told who peeks. Hard limits still apply.</p><form data-peek-words><label>Ask to peek<input aria-label="Ask to peek" autocomplete="off" placeholder="Peek once"></label><button type="submit">Ask</button></form><div class="peek-choices"><button data-peek="once">Peek once</button><button data-peek="room">Show in this room</button><button data-peek="always">Always show this Thing</button></div><div data-peek-result></div><button data-peek-close>Back</button>';
 const run=async scope=>{
  try{
   const now=subject();if(!now||revealBasis(now.room,now.block,now.current)!==basis){ui.close();return;}
   const choice=revealChoice(now.room,now.block,scope,now.current);
   if(scope!=='once'){if(!profiles)throw new Error('A profile is needed to remember this choice.');await profiles.rememberReveal(choice);ui.close();await changed?.();return;}
   const privateLens={...now.current,onceReveals:[choice]};
   // Once is confined to this open card. It never changes the world/profile.
   const result=ui.content.querySelector('[data-peek-result]');result.innerHTML=blockHTML(now.block,now.room,privateLens);bindBlocks(result);result.scrollIntoView({block:'nearest'});
  }catch(error){ui.toast(error.message);}
 };
 ui.content.querySelectorAll('[data-peek]').forEach(button=>button.onclick=()=>run(button.dataset.peek));
 ui.content.querySelector('[data-peek-words]').onsubmit=event=>{event.preventDefault();const text=event.currentTarget.querySelector('input').value.trim().toLowerCase().replace(/[.!]$/,'');const scope={'peek once':'once','show in this room':'room','always show':'always','always show this thing':'always'}[text];if(scope)run(scope);else ui.toast('Say “peek once”, “show in this room”, or “always show this Thing”.');};
 ui.content.querySelector('[data-peek-close]').onclick=()=>ui.close();
 timer=setInterval(()=>{const now=subject();if(!now||revealBasis(now.room,now.block,now.current)!==basis)ui.close();},150);
 return true;
}
