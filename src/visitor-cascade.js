// Brief 39 §7. Public contract: lane/reports/2026-12-09-09.md, item 1.
// This module contains no storage, telemetry, rendering or owner notification.
// It does not decide policy: lane A supplies the current hard/soft decisions.
export const VISITOR_CASCADE_VERSION=1;
const absent=Object.freeze({state:'absent',peekable:false});
const visible=Object.freeze({state:'visible',peekable:false});
const frosted=Object.freeze({state:'frosted',peekable:true,label:'Held back by your Lens'});
const safeBoolean=(fn,node,fallback)=>{try{const value=fn(node);return typeof value==='boolean'?value:fallback;}catch{return fallback;}};

/**
 * nodes: [{id, parents: [id, ...], ...caller-owned data}]. Parents include
 * containment AND a surface anchor's host, using IDs in this same namespace.
 * hard(node): true means forbidden; soft(node): true means a preference hold.
 * revealed(node): a visitor-owned, current-content consent (never authority).
 * owns(node): suppresses an owner's preference frosting, never a hard floor.
 */
export function resolveVisitorCascade(nodes,{hard,soft,revealed=()=>false,owns=()=>false}={}){
 if(!Array.isArray(nodes)||typeof hard!=='function'||typeof soft!=='function')throw new TypeError('A visitor cascade needs nodes and both policy decisions.');
 const records=new Map(),invalid=new Set(),hardState=new Map(),display=new Map();
 for(const node of nodes){
  if(typeof node?.id!=='string'||!node.id)continue;
  if(records.has(node.id))invalid.add(node.id);
  records.set(node.id,node);
  if(node.parents!==undefined&&(!Array.isArray(node.parents)||node.parents.some(id=>typeof id!=='string'||!id)))invalid.add(node.id);
 }
 const parents=new Map(),children=new Map(),waiting=new Map(),queue=[];
 for(const [id,node] of records){
  const deps=Array.isArray(node.parents)?[...new Set(node.parents)]:[];parents.set(id,deps);
  if(deps.some(parent=>!records.has(parent)))invalid.add(id);
  waiting.set(id,invalid.has(id)?0:deps.length);
  for(const parent of deps){const list=children.get(parent)??[];list.push(id);children.set(parent,list);}
  if(waiting.get(id)===0)queue.push(id);
 }
 const ordered=[];
 for(let index=0;index<queue.length;index++){
  const id=queue[index],node=records.get(id);ordered.push(id);
  // Parent results exist before a child can be evaluated. Cycles never enter
  // this queue, nor do their descendants. No recursive stack limit is needed.
  const allowed=!invalid.has(id)&&parents.get(id).every(parent=>hardState.get(parent)===true)&&!safeBoolean(hard,node,true);
  hardState.set(id,allowed);
  for(const child of children.get(id)??[]){const remaining=waiting.get(child)-1;waiting.set(child,remaining);if(remaining===0)queue.push(child);}
 }
 for(const id of ordered){
  const node=records.get(id);
  if(!hardState.get(id)||parents.get(id).some(parent=>display.get(parent)?.state!=='visible')){display.set(id,absent);continue;}
  // A frosted container conceals its children's names, shapes, counts and
  // independent peek buttons. Revealing it re-evaluates every child's floor.
  const held=safeBoolean(soft,node,true);
  display.set(id,held&&!safeBoolean(owns,node,false)&&!safeBoolean(revealed,node,false)?frosted:visible);
 }
 const state=id=>display.get(typeof id==='string'?id:id?.id)??absent;
 const retained=Object.freeze(nodes.filter(node=>state(node).state!=='absent').map(node=>node.id));
 return Object.freeze({version:VISITOR_CASCADE_VERSION,retained,state,allows:node=>state(node).state!=='absent'});
}
