import {permission} from './permissions.js';
// System identity colour. Not exported through a user material/palette control.
export const HALO_COLOUR='#835cff';
const actions=new Map();
export function beginAgentAction(agent,place,grant,current=()=>true){
 const token=Symbol(),entry={agent,place,grant,current};actions.set(token,entry);
 return ()=>actions.delete(token);
}
export function agentGrant(agent,place,lens,rooms,now=Date.now()){
 // Only registered helper records qualify. An authored Thing's isAgent flag,
 // title, material, or copied identity cannot create a system Halo.
 const actor=lens.access?.staffState?.helpers?.find(a=>a.id===agent&&a.isAgent===true&&!a.revokedAt&&(!a.expires||Date.parse(a.expires)>now)&&a.places?.includes(place));
 if(!actor||!rooms[place])return null;
 const rights=permission(rooms[place],{...lens,profileId:actor.id,playAs:'visitor',isAgent:true},now),grant=rights.grant;
 if(!rights.canLook||rights.denied||grant?.to?.person!==actor.id)return null;
 return {actor,grant};
}
export function agentActing(agent,place,grant){
 for(const entry of actions.values())if(entry.agent===agent&&entry.place===place&&entry.grant===grant){try{if(entry.current())return true;}catch{/* A revoked or stale request is idle immediately. */}}
 return false;
}
// A visitor can inspect this helper's authority, never the Place's attendance
// ledger. Project only grant lifecycle entries; do not return arbitrary diffs.
export function agentGrantReceipts(agent,place,data,rooms){
 const room=rooms[place]?.id;
 if(!room||!data.staffState?.helpers?.some(a=>a.id===agent&&a.isAgent&&a.places?.includes(place)))return [];
 const grants=new Map((data.grants??[]).filter(g=>g.room===room&&g.to?.person===agent).map(g=>[g.id,g]));
 const events={access_granted:'Grant issued',invite_created:'Grant issued',grant_superseded:'Grant replaced',access_revoked:'Grant revoked'};
 return (data.ledgers?.[room]??[]).flatMap(entry=>{
  const label=events[entry.action],grant=grants.get(entry.diff?.grant??entry.diff?.id);
  return label&&grant?[{label,time:entry.time,hash:entry.hash,grant:grant.id,scope:grant.scope,expires:grant.expires}]:[];
 });
}
export const haloMarker=(agent,place)=>'halo:'+encodeURIComponent(place)+':'+encodeURIComponent(agent);
export function haloSubject(marker){try{const parts=marker?.split(':');return parts?.length===3&&parts[0]==='halo'?{place:decodeURIComponent(parts[1]),agent:decodeURIComponent(parts[2])}:null;}catch{return null;}}
export function haloBrightness(acting,time,reduced=false){return acting?(reduced?.9:.72+.18*(.5+.5*Math.sin(time*Math.PI))):.56;}
