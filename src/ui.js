import {thresholdHTML} from './threshold-view.js';
import {openLensPeek} from './lens-peek-ui.js';
import {openSavedRecords} from './saved-records-ui.js';
import {recordDetails,optionalCardFields} from './record-card.js';
import {recordLabel} from './record-copy.js';
import {thingSubject,thingTitle,recoveredHall} from './thing-subject.js';
import {showAddressFailure} from './atlas-destinations.js';
import {personalPair,dialLabel,UNSET_HELP,assuranceExplanation} from './lens-state.js';
import {lensStandingHTML,bindLensStanding} from './standing-controls.js';
import {readingCard,bindReadingLinks} from './standing-view.js';
import {bindArrivalSurfaces} from './arrival-surfaces.js';
import {DIALS,asPair,asHard,scoreText,exceeds,DIAL_HELP} from './scores.js';
import {doorControls,bindDoorControls} from './door-controls.js';
import {hallEntry,hallRoom} from './interior-space.js';
import {planRoute} from './travel-plan.js';
import {viewRoom} from './audience.js';
import {styleLabel} from './item-style.js';
import {experienceHTML,bindExperience,layerSettings,bindLayerSettings} from './experience-ui.js';
import {permission,roomTitle} from './permissions.js';
import {graphEdges,graphRoute} from './navigation.js';
import {articleHTML,blockHTML,bindBlocks} from './block-renderer.js';
import {contentStore,roomEntry} from './content.js';
import {identityBadge,authorName,accessSettings,appliedPreset} from './identity.js';
import {atlasGraphHTML,bindAtlasMap} from './atlas-map-view.js';
import {atlasMapModel} from './atlas-map-model.js';
import { ROOMS, EDGES, DISTRICTS, DIMENSIONS, PRESETS } from './data.js';
import { visibleEdge, roomVisible, setPreset } from './rules.js';
const $=id=>document.getElementById(id);
export const escapeHTML=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const icon={seamless:'≈',door:'∩',embedded:'◎',window:'▧'};
const substanceText={none:'View only · substance locked',suggest:'Suggest changes · author decides',branch:'Fork allowed · original stays intact',open:'Open to substance edits'};
const internal=[{id:'map-workbench',from:'studio',to:'workbench',type:'seamless'},{id:'map-family',from:'studio',to:'family',type:'door'}];
export class UI {
  constructor(api){
    this.api=api;this.mode=null;this.sheet=$('sheet');this.content=$('sheet-content');this.lastFocus=null;this.showOthers=false;this.softApproved=new Set();contentStore.subscribe(id=>{if(this.mode==='atlas')this.renderAtlas(true);else if(this.mode==='info'&&this.infoId===id)this.info(id,true);else if(this.mode==='thing'&&this.thingRoom===id)this.renderThing?.();});
    $('sheet-close').onclick=()=>this.close();$('veil').onclick=()=>this.close();
    $('lens-button').onclick=()=>this.api.askAtlas?this.api.askAtlas():this.lens();$('atlas-button').onclick=()=>this.atlas();$('location').onclick=()=>this.api.discover('board');
    $('build-button').onclick=()=>this.api.openBuild();
    $('perf-toggle').onclick=()=>{$('performance').hidden=!$('performance').hidden;};
    $('fullscreen').onclick=async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else if(document.documentElement.requestFullscreen)await document.documentElement.requestFullscreen();else this.toast('Fullscreen is unavailable in this browser.');}catch{this.toast('Fullscreen was not granted. You can keep exploring.');}};
    document.addEventListener('fullscreenchange',()=>{$('fullscreen').setAttribute('aria-label',document.fullscreenElement?'Exit fullscreen':'Enter fullscreen');});
    document.addEventListener('keydown',e=>{if(e.key==='Escape'){this.close();return;}if(e.key==='Tab'&&this.mode){const nodes=[...this.sheet.querySelectorAll('button:not(:disabled),input,a[href],summary,[tabindex="0"]')].filter(el=>!el.closest('[hidden]'));if(!nodes.length)return;const i=nodes.indexOf(document.activeElement);if(e.shiftKey&&(i<=0)){nodes.at(-1).focus();e.preventDefault();}else if(!e.shiftKey&&(i===nodes.length-1)){nodes[0].focus();e.preventDefault();}}});
  }
  open(mode,eyebrow,title){
    if(!this.mode)this.lastFocus=document.activeElement;
    this.api.pause();this.mode=mode;$('sheet-close').hidden=mode==='arrival-paused';$('sheet-close').setAttribute('aria-label',mode==='setup'?'Pause setup':'Close panel');$('sheet-title').textContent=title;$('sheet-eyebrow').textContent=eyebrow;this.sheet.hidden=false;$('veil').hidden=false;document.body.classList.add('panel-open');
    for(const id of ['topbar','bottom-bar','joystick','edge-prompt'])$(id).inert=true;
    this.content.scrollTop=0;$('sheet-close').focus({preventScroll:true});this.api.panelChanged?.();
  }
  close(){if(this.mode==='setup'&&!this.api.state().profiles.completed){this.leaveSetup?.();return;}if(this.mode==='arrival-paused'&&!this.api.state().profiles.completed)return;const closedMode=this.mode;this.mode=null;this.sheet.hidden=true;this.content.replaceChildren();$('veil').hidden=true;document.body.classList.remove('panel-open');for(const id of ['topbar','bottom-bar','joystick','edge-prompt'])$(id).inert=false;this.lastFocus?.focus?.({preventScroll:true});this.api.pause();this.api.panelChanged?.();this.api.panelClosed?.(closedMode);}
  toast(message,options){if(this.api.hud)this.api.hud.notify(message,options);else {$('toast').textContent=message;$('toast').hidden=false;}}
  location(context){
    if(this.mode==='atlas'&&this.mapContext!==context.room)this.renderAtlas(true);
    const r=ROOMS[context.room]??ROOMS.studio,d=DISTRICTS[r.district];$('district-name').textContent=context.inside?`Inside: ${context.inside}`:d.name.toUpperCase();$('district-name').style.color=d.color;$('breadcrumb').textContent=r.address.replaceAll('/',' / ');document.querySelector('.district-dot').style.background=d.color;
  }
  fadeTitle(){clearTimeout(this.titleTimer);$('scene-title').classList.add('faded');}
  title(kind){if(ROOMS[kind]?.arrivalSeed){this.fadeTitle();return;}if(hallRoom(kind)){this.fadeTitle();return;}if(kind==='square'){$('scene-title').classList.remove('faded');$('scene-kicker').textContent='00 / TOWN SQUARE';$('scene-heading').innerHTML='Find your<br><em>own way.</em>';$('scene-subtitle').textContent='Choose your curators. Follow your curiosity.';clearTimeout(this.titleTimer);this.titleTimer=setTimeout(()=>this.fadeTitle(),2400);return;}$('scene-title').classList.remove('faded');$('scene-kicker').textContent=kind==='studio'?'01 / MAKERS ROW':'02 / HISTORY QUARTER';$('scene-heading').innerHTML=kind==='studio'?'A place for<br><em>ideas.</em>':'Under the<br><em>canopy.</em>';$('scene-subtitle').textContent=kind==='studio'?'Nic’s Studio · Tallahassee':'Public places. Shared histories.';clearTimeout(this.titleTimer);this.titleTimer=setTimeout(()=>$('scene-title').classList.add('faded'),2400);}
  prompt(edge){const b=$('edge-prompt');if(!edge){b.hidden=true;return;}b.hidden=false;const r=ROOMS[edge.to];b.innerHTML=`${icon[edge.result.type]} &nbsp; ${edge.interior?'Enter · ':edge.interiorExit?'Exit · ':''}${escapeHTML(roomTitle(r,this.api.state().lens))}<small>${edge.result.reasons.length?escapeHTML(edge.result.reasons[0]):edge.result.type==='seamless'?'Walk through · tap to read':edge.result.type==='window'?'Look through · viewing only':'Tap to preview the crossing'} &nbsp; ↗</small>`;b.onclick=()=>this.api.crossDoor&&edge.result.type==='door'?this.api.crossDoor(edge):edge.interior?this.entrance(edge.interior):edge.interiorExit?this.api.enter(edge):this.edge(edge);}
  lens(keepScroll=false){
    if(this.api.state().lens.preview){this.api.openBuild();return;}
    const scroll=keepScroll?this.content.scrollTop:0,l=this.api.state().lens;
    if(!keepScroll)this.open('lens','Inspector · your twelve dials','Your lens');
    const access=accessSettings(l),simulated=assuranceExplanation(l);
    const results=EDGES.map(e=>visibleEdge(e,l)),hidden=results.filter(r=>r.state==='hidden').length,doors=results.filter(r=>r.type==='door').length;
    this.content.innerHTML=`
      <p class="lens-assurance">${simulated}</p><button id="lens-profiles" class="secondary">Viewing as: ${escapeHTML(l.profileName)} · Switch profile ↗</button>
      <p class="summary" aria-live="polite">${hidden} connection${hidden===1?'':'s'} hidden · ${doors} doors in your Atlas.<br>Change the lens. The place changes around you.</p>
      ${l.isAgent?`<span class="section-label">An agent’s view · read-only</span><pre id="agent-view">${escapeHTML(JSON.stringify({visitor:{identity:'agent',preset:l.preset,limits:access.limits,hardLimits:access.hard},rooms:Object.entries(ROOMS).filter(([id,r])=>r.visibility!=='private'&&roomVisible(id,l)&&permission(r,l).canLook).map(([id,r])=>({id:r.id,address:r.address,author:r.author,summary:r.substance.summary,content:r.content,measured:r.measured,permissions:r.permissions})),crossings:EDGES.filter(e=>visibleEdge(e,l).state!=='hidden').map(e=>({from:ROOMS[e.from].id,to:ROOMS[e.to].id,...visibleEdge(e,l)}))},null,2))}</pre>`:''}

      <p class="muted">The higher of declared and measured scores governs each crossing.</p>
      <h3>Your dimensions</h3><p>${UNSET_HELP}</p><p>${DIAL_HELP} Both dials bind independently. Hard locks cannot be raised at a door.</p><button id="advanced-toggle" class="secondary" aria-expanded="${this.advanced!==false}">Six dimensions ${this.advanced!==false?'−':'＋'}</button>
      <div id="advanced" ${this.advanced!==false?'':'hidden'}>${DIALS.map(([k,axis,label])=>{const key=k+(axis==='amount'?'':'-'+axis),limit=asPair(l.limits[k])[axis],hard=asHard(l.hard[k])[axis];return `<div class="advanced-row"><label for="limit-${key}">${label}</label><output id="value-${key}">${dialLabel(l.limits[k][axis])}</output><input id="limit-${key}" data-limit="${key}" data-dimension="${k}" data-axis="${axis}" aria-label="${label} limit" type="range" min="0" max="3" step="1" value="${limit}"><button data-lock="${key}" data-dimension="${k}" data-axis="${axis}" class="lock-button ${hard!==null?'active':''}" aria-pressed="${hard!==null}">${hard!==null?'Locked at '+hard:'Soft limit'}<br>${hard!==null?'Unlock':'Lock here'}</button></div>`;}).join('')}<p class="muted">Above a soft limit: a preview door. Above a locked limit: no connection. A lock stays at its own value until you unlock it.</p></div>
      <details class="lens-starting-positions"><summary>Starting positions · optional</summary><div class="chips">${Object.keys(PRESETS).map(k=>`<button data-preset="${k}" class="${l.preset===k?'active':''}" aria-pressed="${l.preset===k}">${k}</button>`).join('')}</div></details>
      <span class="section-label">Show me</span><div class="chips">${[['real','Named'],['pseudonym','Pseudonymous'],['anonymous','Anonymous presentation'],['agent','Agents']].map(([k,t])=>`<button data-show="${k}" class="${l.show[k]?'active':''}" aria-pressed="${l.show[k]}">${t}${k==='agent'?`<small>${l.show.agent?'Visible':'Dimmed'}</small>`:''}</button>`).join('')}</div><p class="muted">Agents are always visible. Their switch only dims them.</p>
      ${lensStandingHTML(l)}<button id="lens-record" class="secondary">Your record</button><button id="lens-staff" class="secondary">Helpers & agent inbox for this Place</button><button id="lens-discovery" class="secondary">Town Square, trails & starting place</button><button id="lens-diagnostics" class="secondary">Diagnostics & rendering quality</button><span class="section-label">Saved preferences</span><div class="settings-form form-columns"><label>Depth<select data-preference="depth">${['Glance','Standard','Deep'].map(v=>`<option ${l.depth===v?'selected':''}>${v}</option>`).join('')}</select></label><label>Supporting records from<select data-preference="trustFrom">${['Author','Vouched','Academic','Community'].map(v=>`<option value="${v}" ${l.trustFrom===v?'selected':''}>${recordLabel(v)}</option>`).join('')}</select></label><label>Preferred form<select data-preference="form">${[['3d','3D'],['card','Cards'],['page','Page'],['narration','Narrate'],['text','Text']].map(([v,t])=>`<option value="${v}" ${l.form===v?'selected':''}>${t}</option>`).join('')}</select></label><label>Style preference<select data-preference="stylePreset">${['Studio','Documentary','Gallery','Kids'].map(v=>`<option ${l.stylePreset===v?'selected':''}>${v}</option>`).join('')}</select></label></div><p class="muted">Preferences travel with this profile. 3D, cards and Page use the same content. Narration remains queued. Style and layer choices affect only this profile.</p><section class="settings-form">${layerSettings(l)}</section><button id="lens-done" class="primary">Walk this version of the world ↗</button>`;
    bindLensStanding(this.content,l,()=>this.lensChange());
    bindLayerSettings(this.content,l,()=>this.lensChange());
    $('lens-record').onclick=()=>this.api.actorRecord(l.profileId);
    $('lens-staff').onclick=()=>this.api.staff();
    $('lens-discovery').onclick=()=>this.api.discover('settings');
    $('lens-diagnostics').onclick=()=>{this.close();this.api.diagnostics.panel.hidden=false;document.body.classList.add('diagnostics-open');this.api.diagnostics.refresh();};
    $('lens-profiles').onclick=()=>this.api.openProfiles();
    this.content.querySelectorAll('[data-preset]').forEach(b=>b.onclick=()=>{setPreset(l,b.dataset.preset);this.lensChange();});
    this.content.querySelectorAll('[data-show]').forEach(b=>b.onclick=()=>{l.show[b.dataset.show]=!l.show[b.dataset.show];this.lensChange();});
    this.content.querySelectorAll('[data-lock]').forEach(b=>b.onclick=()=>{const k=b.dataset.dimension,a=b.dataset.axis;l.hard[k]=asHard(l.hard[k]);l.hard[k][a]=l.hard[k][a]===null?asPair(l.limits[k])[a]:null;l.preset='Custom';this.lensChange();});
    this.content.querySelectorAll('[data-limit]').forEach(i=>{i.oninput=()=>{$('value-'+i.dataset.limit).textContent=i.value;};i.onchange=()=>{const k=i.dataset.dimension;l.limits[k]=personalPair(l.limits[k]);l.limits[k][i.dataset.axis]=+i.value;l.preset='Custom';this.lensChange();};});
    this.content.querySelectorAll('[data-preference]').forEach(input=>input.onchange=()=>{l[input.dataset.preference]=input.value;if(input.dataset.preference==='form'&&input.value==='page'){this.api.openPage();return;}this.lensChange();});
    $('advanced-toggle').onclick=()=>{this.advanced=this.advanced===false;this.lens(true);};$('lens-done').onclick=()=>this.close();this.content.scrollTop=scroll;
  }
  lensChange(){const old=this.content.scrollTop;this.api.lensChanged();$('lens-badge').textContent=appliedPreset(this.api.state().lens);this.lens(true);this.content.scrollTop=old;}
  info(id,preserve=false){
    const oldScroll=this.content.scrollTop;if(!preserve)this.softApproved.clear();this.infoId=id;
    const source=ROOMS[id],r=source&&viewRoom(source,this.api.state().lens);if(!r)return;
    if(r.visibility==='private'||!permission(r,this.api.state().lens).canLook){if(!permission(r,this.api.state().lens).visible){this.close();return;}this.open('info','Boundary','Private space');this.content.innerHTML=`<p>Private space, something is here.</p><p class="address">${escapeHTML(r.address)}</p><button id="boundary-access">Knock / manage access</button>`;$('boundary-access').onclick=()=>this.api.accessRoom(id);return;}
    if(!roomVisible(id,this.api.state().lens)){this.close();return;}
    this.open('info',DISTRICTS[r.district]?.name??'Place',r.title??'Untitled Place');
    const {authors,forks}=optionalCardFields(r);
    this.content.innerHTML=`<p class="address">${escapeHTML(r.address)}</p><div class="identity">${authors.map(a=>`<div class="author-record"><strong>Author: ${escapeHTML(authorName(a))}</strong><span class="badge ${a.isAgent?'agent':''}">${escapeHTML(identityBadge(a))}</span></div>`).join('')||'<span>Author not supplied.</span>'}</div>
      ${recordDetails(()=>readingCard(r,this.api.state().lens))}${recordDetails(()=>articleHTML(id,this.api.state().lens,{approved:this.api.state().approvedRooms?.includes(id),softApproved:this.softApproved}))}
      ${id==='market'&&exceeds(r.measured.sensory,r.content.sensory)?`<p class="reason">Night Market reads louder than it says: Sensory ${scoreText(r.measured.sensory)}, declared ${scoreText(r.content.sensory)}.</p>`:''}
      <div class="info-grid"><div class="info-box"><small>Substance</small>${substanceText[r.permissions?.substance]??'Substance permissions not supplied.'}</div><div class="info-box"><small>Style</small>${escapeHTML(styleLabel(r))}</div></div>
      <p class="muted">${forks?forks.length+' fork records on file.':'Fork records not supplied.'} Available now: 3D · this card · Page.</p>
      ${recordDetails(()=>experienceHTML(id,this.api.state().lens))}<button id="info-staff" class="secondary">Helpers · helpers for this Place</button><button id="info-access" class="secondary">Access & room receipts</button><button id="info-page" class="secondary">Read in Page form</button><button id="info-close" class="primary">Back to the walk</button>`;
    bindExperience(this.content,id,this.api.state().lens,{peek:(room,layer)=>this.api.peekLayer(room,layer),changed:next=>{this.api.experienceChanged(next);this.info(id,true);},message:text=>this.toast(text)});
    $('info-staff').onclick=()=>this.api.staff(id);$('info-access').onclick=()=>this.api.accessRoom(id);$('info-close').onclick=()=>this.close();$('info-page').onclick=()=>this.api.openPage(id);
    bindReadingLinks(this.content,ref=>this.api.readings(ref));
    bindArrivalSurfaces(this.content,r,this.api.state().lens,this.api.state().profiles?.arrivalRecords,{related:next=>this.api.readRoom(next)});
    bindBlocks(this.content,{peek:block=>this.peek(id,block),related:next=>this.api.readRoom(next),allow:block=>{this.softApproved.add(block);this.info(id,true);}});if(preserve)this.content.scrollTop=oldScroll;
  }
  peek(roomKey,blockId){return openLensPeek({roomKey,blockId,lens:()=>this.api.state().lens,profiles:this.api.state().profiles,changed:()=>{this.api.revealsChanged?.();this.close();}});}
  thing(roomKey,blockId){
    const hall=recoveredHall({placeId:roomKey,thingId:blockId},this.api.state().lens);if(hall){this.entrance(hall.id);return;}
    this.softApproved.clear();const subject=thingSubject(roomKey,blockId,this.api.state().lens);if(!subject){this.toast('This Thing is unavailable through your current Lens.');return;}
    this.thingRoom=roomKey;const {room,block}=subject;this.open('thing','Thing · '+room.title,thingTitle(block));
    const render=this.renderThing=()=>{
      const current=thingSubject(roomKey,blockId,this.api.state().lens);if(!current){this.close();return;}
      $('sheet-title').textContent=current.block.frosted?'Held back by your Lens':thingTitle(current.block);
      this.content.innerHTML=`<p class="thing-context">In ${escapeHTML(current.room.title)} · this card and its readings belong to this Thing.</p>${recordDetails(()=>blockHTML(current.block,current.room,this.api.state().lens,{approved:this.api.state().context.room===roomKey,softApproved:this.softApproved}))}<button id="thing-closer" ${this.api.canCloser?.(roomKey,blockId)?'':'disabled'}>See it up close</button><button id="thing-place">Containing Place info</button><button id="thing-back">Back to the walk</button>`;
      bindBlocks(this.content,{peek:id=>this.peek(roomKey,id),related:next=>this.api.readRoom(next),allow:id=>{this.softApproved.add(id);render();}});bindReadingLinks(this.content,ref=>this.api.readings(ref));
      $('thing-closer').onclick=()=>this.api.closer(roomKey,blockId);$('thing-place').onclick=()=>this.info(roomKey);$('thing-back').onclick=()=>this.close();
    };render();
  }
  entrance(id){
    const edge=hallEntry(id),result=visibleEdge(edge,this.api.state().lens),room=ROOMS[id];if(result.state==='hidden')return;
    const view=viewRoom(room,this.api.state().lens),overview=result.rights?.canLook?(view.substance?.summary||view.substance?.body||'No overview supplied for this Place.'):'Private space, something is here.';
    this.open('entrance',DISTRICTS[room.district].name+' · hall entrance',roomTitle(room,this.api.state().lens));
    this.content.innerHTML=`<p class="address">${escapeHTML(room.address)}</p><p class="hall-overview">${escapeHTML(overview)}</p>${thresholdHTML(room,this.api.state().lens)}${result.reasons.map(r=>`<p class="reason">${escapeHTML(r)}</p>`).join('')}${result.rights?.canEnter?'<button id="hall-enter" class="primary">Enter ↗</button>':''}${result.rights?.canLook?'<button id="hall-info" class="secondary">Place info</button><button id="hall-page" class="secondary">Read in Page form</button><button id="hall-staff" class="secondary">Helpers · ask the Docent</button>':''}<button id="hall-access" class="secondary">Knock / manage access</button>`;
    $('hall-enter')?.addEventListener('click',()=>{this.close();this.api.enter(edge);});$('hall-info')?.addEventListener('click',()=>this.info(id));$('hall-page')?.addEventListener('click',()=>this.api.openPage(id));$('hall-staff')?.addEventListener('click',()=>this.api.staff(id));$('hall-access').onclick=()=>this.api.accessRoom(id);
  }
  edge(edge){
    const result=visibleEdge(edge,this.api.state().lens);if(result.state==='hidden'){this.toast('This connection is outside your current lens.');return;}
    const room=ROOMS[edge.to];this.open('edge',`${icon[result.type]} ${result.type} crossing`,roomTitle(room,this.api.state().lens));
    this.content.innerHTML=`<p class="address">${escapeHTML(room.address)}</p>${doorControls(edge.to,this.api.state().lens)}<p>${result.rights?.canLook?escapeHTML(room.substance?.summary??'Private space, something is here.'):'Private space, something is here.'}</p>
      ${result.reasons.map(r=>`<p class="reason">${escapeHTML(r)}</p>`).join('')}
      ${result.oddness.length?`<p class="summary">Reads differently: ${escapeHTML(result.oddness.join(' · '))}.</p>`:''}
      <p class="muted">${result.type==='window'?'A view-only connection. You can look through and read the card; you cannot cross.':result.type==='embedded'?'Inside the Broadcast booth. The host’s rules also apply here.':result.type==='seamless'?'An open connection. Ground and light blend as you walk through.':result.reasons.length?'Preview this crossing before choosing to enter. Your overall lens stays unchanged.':'A threshold between places. The target owner has approved this connection.'}</p>
      ${result.rights?.canLook?'<button id="edge-read" class="secondary">Read the room card</button>':''}<button id="edge-access" class="secondary">Knock / manage access</button>
      ${edge.travel?'<button id="cancel-route" class="secondary">Cancel route</button>':''}
      ${result.type!=='window'&&result.rights?.canEnter?`<button id="edge-enter" class="primary" ${result.admission?.blocked?'disabled':''}>${result.type==='seamless'?'Continue walking':`Enter ${escapeHTML(room.title)}`} ↗</button>`:''}`;
    bindDoorControls(this.content,this.api.state().access,()=>this.api.state().lens,()=>this.edge(edge));
    if($('cancel-route'))$('cancel-route').onclick=()=>{this.api.cancelTravel();this.close();};
    if($('edge-read'))$('edge-read').onclick=()=>this.info(edge.to);$('edge-access').onclick=()=>this.api.accessRoom(edge.to);
    if($('edge-enter'))$('edge-enter').onclick=()=>{this.close();if(edge.travel)this.api.enter({...edge,result});else if(result.type==='seamless')this.toast('Follow the open path. No threshold to confirm.');else this.api.enter({...edge,result});};
  }
  atlas(){
    this.mapSelected=null;this.mapViewState={};this.open('atlas','Live Places and Things through your Lens','Atlas Map');this.renderAtlas();
  }
  savedRecords(){openSavedRecords(this,this.api.state().access,()=>this.api.state().lens,{go:id=>this.api.travel(id)});}
  renderAtlas(preserve=false){
    const {lens,context,access,kind,position}=this.api.state(),model=atlasMapModel(lens,context.room,{showOthers:this.showOthers,columns:innerWidth<600?1:2,scene:kind,position}),byId=new Map(model.places.map(p=>[p.id,p]));
    const scroll=this.content.scrollTop,focus=document.activeElement?.id,address=this.content.querySelector('[name=address]')?.value??'',selected=this.mapSelected;
    const places=access?.places(lens)??{pins:[],recent:[]},list=ids=>ids.filter(id=>byId.get(id)?.visible).map(id=>`<button data-place="${escapeHTML(id)}">${escapeHTML(byId.get(id).title)}</button>`).join('')||'<span class="muted">No places yet.</span>';
    this.content.innerHTML=`<p id="map-here" role="status"><strong>You are here · ${escapeHTML(roomTitle(ROOMS[context.room],lens))}</strong></p>${atlasGraphHTML(model)}<div id="map-detail" aria-live="polite" hidden></div><div class="atlas-saved"><button id="atlas-records">Your pins, recent Places & kept answers</button><button id="atlas-home">My home</button><button id="atlas-ask-destination">Ask where to go</button></div><button id="atlas-square">Town Square</button><div class="atlas-saved"><details><summary>Pins</summary>${list(places.pins)}</details><details><summary>Recent places</summary>${list(places.recent)}</details></div><div class="row"><label for="show-others">Show what others see</label><button id="show-others" role="switch" aria-checked="${this.showOthers}">${this.showOthers?'On':'Off'}</button></div><details class="address-manual"><summary>Exact address · manual</summary><form id="atlas-address" class="address-form"><label>Room address<input name="address" placeholder="tlh/tallahassee/1956" required></label><button type="submit">Go</button></form></details>`;
    this.mapViewState=bindAtlasMap(this.content,model,this.mapViewState);this.mapContext=context.room;this.mapModel=model;this.content.querySelector('[name=address]').value=address;
    $('atlas-ask-destination').onclick=()=>this.api.askAtlas();$('atlas-address').onsubmit=async e=>{e.preventDefault();const form=e.currentTarget;try{const r=await this.api.address(form.elements.address.value);if(!r?.ok)showAddressFailure(form,r?.message??'The address could not be opened. Nothing has been crossed.');}catch(error){showAddressFailure(form,error.message);}};
    $('atlas-records').onclick=()=>this.savedRecords();$('atlas-square').onclick=()=>this.api.travel('square');$('atlas-home').onclick=()=>this.api.home();$('show-others').onclick=()=>{this.showOthers=!this.showOthers;this.renderAtlas(true);};
    const bind=(selector,action)=>this.content.querySelectorAll(selector).forEach(el=>{el.onclick=()=>action(el);el.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();action(el);}};});
    bind('[data-place]',e=>this.mapRoom(e.dataset.place));bind('[data-map-node]',e=>this.mapRoom(e.dataset.mapNode));bind('[data-map-edge]',e=>this.mapRoom(model.edges.find(x=>x.id===e.dataset.mapEdge).to));bind('[data-map-thing]',e=>this.thing(e.dataset.thingRoom,e.dataset.mapThing));
    if(preserve&&selected&&byId.get(selected)?.visible)this.mapRoom(selected,false);if(preserve){this.content.scrollTop=scroll;if(focus)document.getElementById(focus)?.focus({preventScroll:true});}
  }
  mapRoom(id,scroll=true){
    this.mapSelected=id;
    const {lens,context,access}=this.api.state(),r=ROOMS[id],result=roomEntry(id,lens,EDGES),rights=permission(r,lens);if(!rights.visible)return;
    const route=planRoute(context.room,id,lens),canGo=route!==null&&result.state!=='hidden',pinned=access?.places(lens).pins.includes(id);
    $('map-detail').hidden=false;$('map-detail').innerHTML=`<strong>${escapeHTML(roomTitle(r,lens))}</strong><p>${result.state==='hidden'?'Hidden by this lens':result.type} · ${escapeHTML(result.reasons.join(' · ')||result.oddness?.join(' · ')||'Within your lens')}</p>
      ${canGo?`<button id="map-travel" class="primary">Travel here</button>${graphRoute(context.room,id,lens)!==null?'<button id="map-waypoint">Set waypoint</button>':''}`:''}
      ${result.state!=='hidden'&&rights.canLook?'<button id="map-read-page" class="secondary">Read in Page form</button>':''}
      ${result.state!=='hidden'?`<button id="map-access">${rights.canLook?'Access & receipts':'Knock'}</button>`:''}
      ${canGo?`<button id="map-pin">${pinned?'Unpin':'Pin this place'}</button>`:''}`;
    if($('map-travel'))$('map-travel').onclick=()=>{this.close();this.api.travel(id);};if($('map-waypoint'))$('map-waypoint').onclick=()=>{this.api.waypoint(id);this.close();};if($('map-read-page'))$('map-read-page').onclick=()=>this.api.openPage(id);if($('map-access'))$('map-access').onclick=()=>this.api.accessRoom(id);if($('map-pin'))$('map-pin').onclick=()=>{access.pin(id,lens);this.mapRoom(id);};if(scroll)$('map-detail').scrollIntoView({block:'nearest',behavior:'smooth'});
  }
  guide(){
    this.open('guide','The first walk','Welcome to the studio');this.content.innerHTML=`<p>Left thumb to walk. Drag the scene with your right thumb to look. Tap an object or a glowing threshold to explore.</p><div class="info-box"><small>Find your way</small>Straight ahead: the amber door to Tallahassee.<br>Left: the Studio agent and the workbench.<br>Right: the view-only lab window.<br>Along the left side: the blue listening booth.<br>Follow the green path right to the Commons and Night Market.</div><p class="muted">Try Unverified visitor, then Child in the profile switcher. Built-in profiles show TEST MODE. Open the Atlas to see which connections changed. The small ◈ button below reveals frame rate and draw calls.</p><button class="primary" id="guide-close">Let’s walk</button><button class="secondary" id="return-home">Return to studio entrance</button>`;$('guide-close').onclick=()=>this.close();$('return-home').onclick=()=>{this.close();this.api.home();};
  }
  performance({fps,calls,ratio,kind,level}){if($('performance').hidden)return;$('performance').textContent=`${Math.round(fps)} fps  ·  ${calls} draws · ${hallRoom(kind)?'Hall':kind==='studio'?'Studio':kind==='square'?'Square':'Tallahassee'} · DPR ${ratio.toFixed(2)} · ${level??''}`;}
}
