import {DIMENSIONS,validPair} from './scores.js';
import {BUILDER_ATLAS_AREAS,extensionAreas} from './atlas-builder-contract.js';
import {lightingRequest,stageName} from './stage-presets.js';

export const ATLAS_INTENT_SCHEMA={name:'atlas-personal-intent-v1'};
export const ATLAS_AREAS=['lens','travel','discovery',...Object.keys(BUILDER_ATLAS_AREAS),'standing'];
export const ATLAS_SCOPES=['look','suggest','edit'];
export const AREA_LABELS={lens:'Lens',travel:'Travel',discovery:'Discovery',...BUILDER_ATLAS_AREAS,standing:'Standing'};
const clear=text=>({kind:'clarify',text});
const areaWords={lens:'lens',travel:'travel|trips?|crossings?|visits?',discovery:'discovery|search',build:'build|building|builder',sources:'sources?|uploads?',standing:'standing(?: records| preferences| rules)?'};
const areaNames=Object.values(AREA_LABELS).join(', ');
const areasIn=text=>ATLAS_AREAS.filter(area=>new RegExp('\\b('+areaWords[area]+')\\b','i').test(text));
const clause=(text,start)=>text.match(new RegExp(start+'\\s+([^.;\\n]+)','i'))?.[1]?.trim()??'';

// Local interpretation, through ai.request. It cannot actuate anything.
export function atlasIntent(text,{limits={},place}={}){
 if(typeof text!=='string'||!text.trim()||text.length>1600)throw new Error('Use one request of up to 1,600 characters.');
 const lighting=lightingRequest(text,place);if(lighting)return place?lighting:clear('Enter your Place before changing its lighting.');
 const topic=/\b(?:what['’]?s new|what is new|since I was last|recent updates)\b/i.test(text)?'news':/\b(?:clubs?|groups?)\b.*\b(?:join|here|available)\b/i.test(text)?'clubs':/\b(?:anyone else|who (?:is|can I follow)|people here|busy|right now)\b/i.test(text)?'people':null;
 if(topic&&/^(?:what|where|who|is|are|can|does|did|anyone|how|when)\b/i.test(text))return {kind:'index',topic,query:text};
 // Questions about a Place are reads, not implicit requests to travel or edit a dial.
 if(/^(?:please\s+)?(?:take|bring|lead|guide|send)\s+(?:me|us)\b|^(?:please\s+)?(?:go|travel|head)\s+to\b/i.test(text))return /\bbusy\b/i.test(text)?{kind:'index',topic:'people',query:text}:{kind:'destination',query:text};
 if(/^where am i[?.! ]*$/i.test(text))return {kind:'destination',query:text};
 if(/^where(?:['’]s|\s+(?:is|are|can i find))\b/i.test(text))return {kind:'place-question',question:'location',query:text};
 if(/^(?:what(?:['’]s| is)|tell me about)\s+/i.test(text)&&!/^what(?:['’]s| is) new\b/i.test(text)){
  if(/\b(?:the |my )?lens[?.! ]*$/i.test(text))return clear('Your Lens controls what you see. Each dimension has an amount and a graphicness dial, from 0 to 3. Ask for a change, or open Your records to inspect the dials. Fixed limits still apply.');
  return {kind:'place-question',question:'overview',query:text};
 }
 const areas=areasIn(text.replace(/\bstanding (?=(?:edit|look|suggest|access|grant|permission))/ig,''));
 if(/\b(revoke|remove|end|suspend)\b.*\bgrant\b|\b(?:turn off|stop) (?:the )?atlas\b|\bstop helping\b/i.test(text))return {kind:'revoke',areas};
 if(/\b(?:narrow|only help|only allow|limit atlas)\b/i.test(text))return areas.length?{kind:'narrow',areas,scope:/\blook|read.only\b/i.test(text)?'look':/\bsuggest\b/i.test(text)?'suggest':null}:clear('Which areas should Atlas keep?');
 const posture=['Quiet','Conversational','Proactive'].find(p=>new RegExp('\\b'+p+'\\b','i').test(text));
 if(posture){
  areas.splice(0,areas.length,...areasIn(text.split(/[.;\n]/)[0]));
  if(!areas.length)return clear('Which area should use that initiative setting? Choose from '+areaNames+'.');
  const unasked=clause(text,'(?:you may|may act unasked:|unasked:)'),alwaysAsk=clause(text,'(?:always ask(?: me)?(?: before)?|must ask:)'),watch=clause(text,'(?:watch for|watch:)');
  if(posture==='Proactive'&&(!unasked||!alwaysAsk||!watch))return clear('For Proactive, tell Atlas what it may do unasked, what it must always ask about, and what to watch for. Nothing has changed.');
  return {kind:'envelope',areas,posture,specification:text,unasked,alwaysAsk,watch:watch?[watch]:[]};
 }
 if(/\b(grant|allow|let|permission|access)\b/i.test(text)){
  if(!areas.length&&/\b(?:everything|full|all areas|standing edit access)\b/i.test(text))areas.push(...ATLAS_AREAS);
  if(!areas.length)return clear('Name the areas Atlas may help with. Choose from '+areaNames+' and say whether the grant is standing or leased.');
  const duration=text.match(/\b(?:for|lease(?:d)?(?: for)?)\s+(\d+)\s*(minutes?|hours?|days?)\b/i),standing=/\bstanding\b/i.test(text);
  if(standing&&duration)return clear('Choose a standing grant or one lease duration, so the grant has one clear end condition.');
  if(!standing&&!duration)return clear('Should this grant be standing, or leased for a number of minutes, hours or days?');
  const scope=/\b(?:read|look)(?:-only)?\b/i.test(text)?'look':/\bsuggest(?:ions)?(?:-only)?\b/i.test(text)?'suggest':/\b(edit|apply|change|set|take|act|help)\b/i.test(text)?'edit':null;
  if(!scope)return clear('What may Atlas do: look at those areas, suggest changes, or apply changes after your confirmation?');
  return {kind:'grant',areas,scope,durationMs:standing?null:Number(duration[1])*({minute:60000,hour:3600000,day:86400000}[duration[2].toLowerCase().replace(/s$/,'')])};
 }
 const names=/\b(violence|sexual(?: content)?|language|disturbing(?: themes)?|viewpoint|sensory)\b/gi,matches=[...text.matchAll(names)],changes={};
 for(let i=0;i<matches.length;i++){
  const match=matches[i],key=match[1].toLowerCase().split(' ')[0],part=text.slice(match.index+match[0].length,matches[i+1]?.index??text.length),before=text.slice(0,match.index);
  if(changes[key])return clear('That dimension appears more than once. Give one amount and graphicness pair for each dimension you want to change.');
  const pair=part.match(/(?:to\s+)?(\d+)\s*[×x]\s*(\d+)/i),amount=part.match(/amount\s*(?:to|at|=|:)?\s*(\d+)/i),graphic=part.match(/graphicness\s*(?:to|at|=|:)?\s*(\d+)/i);
  if(pair)changes[key]={amount:Number(pair[1]),graphicness:Number(pair[2])};
  else if(amount&&graphic)changes[key]={amount:Number(amount[1]),graphicness:Number(graphic[1])};
  else if(amount||graphic)return clear(`For ${DIMENSIONS.find(([k])=>k===key)[1]}, name both amount and graphicness. Neither dial has changed.`);
  else {
   const adjective=before.match(/\b(no|less|more|mild|low|high)\s*$/i)?.[1]?.toLowerCase()??part.match(/\b(none|less|more|mild|low|high)\b/i)?.[1]?.toLowerCase();
   if(['no','none','mild','low','high'].includes(adjective)){const n={no:0,none:0,mild:1,low:1,high:3}[adjective];changes[key]={amount:n,graphicness:n};}
   else if(['less','more'].includes(adjective)&&validPair(limits[key])){const delta=adjective==='less'?-1:1;changes[key]={amount:Math.max(0,Math.min(3,limits[key].amount+delta)),graphicness:Math.max(0,Math.min(3,limits[key].graphicness+delta))};}
   else return clear(`What amount and graphicness do you want for ${DIMENSIONS.find(([k])=>k===key)[1]}? Each dial runs from 0 to 3.`);
  }
 }
 if(Object.keys(changes).length)return {kind:'lens',changes};
 if(/\b(?:keep (?:it|things) gentle|gentle (?:please|lens|settings))\b/i.test(text))return {kind:'lens',changes:Object.fromEntries(DIMENSIONS.map(([key])=>[key,{amount:key==='sexual'?0:1,graphicness:key==='sexual'?0:1}]))};
 if(topic)return {kind:'index',topic,query:text};
 if(/^(?:what|why|how|is|are|does|did|can|who|when)\b/i.test(text)&&!/^where\b/i.test(text))return clear('I do not have a record-backed answer to that question here. A Place’s Docent can answer from its readable Things; you can also ask about groups, shared presence or dated updates.');
 return {kind:'destination',query:text};
}

export function validateAtlasIntent(value){
 if(value?.kind==='extension'){extensionAreas(value);return value;}
 const fields={lighting:['place','preset'],'place-question':['question','query'],index:['topic','query'],clarify:['text'],grant:['areas','scope','durationMs'],envelope:['areas','posture','specification','unasked','alwaysAsk','watch'],revoke:['areas'],narrow:['areas','scope'],lens:['changes'],trip:['target','choice','description'],destination:['query']};
 if(!value||!fields[value.kind]||Object.keys(value).some(k=>!['kind',...fields[value.kind]].includes(k)))throw new Error('Invalid Atlas intent.');
 if(value.kind==='lighting'){if(typeof value.place!=='string'||!value.place.trim()||value.place.length>320||!stageName(value.preset))throw new Error('Choose Daylight, Evening, Gallery or Hearth for the current Place.');return value;}
 if(value.kind==='place-question'){if(!['overview','location'].includes(value.question)||typeof value.query!=='string'||!value.query.trim()||value.query.length>1600)throw new Error('Invalid Place question.');return value;}
 if(value.kind==='index'){if(!['news','clubs','people'].includes(value.topic)||typeof value.query!=='string'||value.query.length>1600)throw new Error('Invalid index question.');return value;}
 if(value.kind==='clarify'){if(typeof value.text!=='string'||!value.text||value.text.length>2000)throw new Error('Invalid clarification.');return value;}
 if(value.kind==='destination'){if(typeof value.query!=='string'||!value.query.trim()||value.query.length>1600)throw new Error('Name a Place to find.');return value;}
 if(value.kind==='lens'){if(!value.changes||Array.isArray(value.changes)||!Object.keys(value.changes).length||Object.entries(value.changes).some(([k,p])=>!DIMENSIONS.some(([id])=>id===k)||!validPair(p)))throw new Error('Each dimension needs both dials from 0 to 3.');return value;}
 if(value.kind==='trip'){if(typeof value.target!=='string'||value.target.length>200||!['inside','door','outside'].includes(value.choice)||typeof value.description!=='string'||value.description.length>12000)throw new Error('Invalid trip proposal.');return value;}
 if(!Array.isArray(value.areas)||new Set(value.areas).size!==value.areas.length||value.areas.some(a=>!ATLAS_AREAS.includes(a))||!value.areas.length&&value.kind!=='revoke')throw new Error('Choose supported areas.');
 if(value.kind==='grant'&&(!ATLAS_SCOPES.includes(value.scope)||value.durationMs!==null&&(!Number.isInteger(value.durationMs)||value.durationMs<=0||value.durationMs>365*86400000)))throw new Error('Choose a valid scope and a lease of up to one year, or standing.');
 if(value.kind==='narrow'&&value.scope!==null&&!ATLAS_SCOPES.includes(value.scope))throw new Error('Choose a supported scope.');
 if(value.kind==='envelope'){
  if(!['Quiet','Conversational','Proactive'].includes(value.posture)||['specification','unasked','alwaysAsk'].some(k=>typeof value[k]!=='string'||value[k].length>1600)||!Array.isArray(value.watch)||value.watch.some(s=>typeof s!=='string'||!s.trim()||s.length>1600))throw new Error('Invalid initiative specification.');
  if(value.posture==='Proactive'&&(!value.unasked||!value.alwaysAsk||!value.watch.length))throw new Error('Proactive requires your full specification.');
 }
 return value;
}
