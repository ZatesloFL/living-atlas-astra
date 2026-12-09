import {haloSubject} from './agent-halo.js';
import {frostSubject} from './visitor-frost-world.js';
import {safeArrivalPosition} from './arrival-position.js';
import {tripDetails} from './trip-words.js';
import {doorAgreement} from './travel-agreement.js';
import {AtlasUI} from './atlas-ui.js';
import {mountReturnControl} from './navigation-return.js';
import {entranceSpot} from './visit-return.js';
import {resolveHolderDestination} from './holder-destinations.js';
import {visitorHUD} from './visitor-hud.js';
import {pickedThing,thingSubject,pickedRecoveredHall} from './thing-subject.js';
import {localSegment,viewingSpot,airPointAllowed} from './visitor-viewpoint.js';
import {manualDestination} from './atlas-destinations.js';
import {publishedPiecesInWorld} from './builder-find.js';
export async function startAtlas(diag){
const THREE=await diag.asyncRun('engine module',()=>import('../vendor/three/three.module.min.js'));
const {ROOMS,EDGES}=await diag.asyncRun('data module',()=>import('./data.js'));
const {Renderer}=await diag.asyncRun('renderer module',()=>import('./renderer.js'));
const {Controls,SPAWN_Z}=await diag.asyncRun('controls module',()=>import('./controls.js'));
const {mediaContext,stopMedia}=await import('./kit-ui.js');
const {hallRoom,hallEntry,hallExit,hallExteriorFallback,spatialArrival}=await import('./interior-space.js');
const {World}=await diag.asyncRun('world module',()=>import('./world.js'));
const {WorldLabels}=await diag.asyncRun('labels module',()=>import('./labels.js'));
const {HUD}=await import('./hud.js');const hud=window.atlasHud??new HUD();
const {UI}=await diag.asyncRun('UI module',()=>import('./ui.js'));
const {ProfileStore}=await diag.asyncRun('profiles module',()=>import('./profiles.js'));
const {ProfileUI}=await diag.asyncRun('profile UI module',()=>import('./profile-ui.js'));
const {roomEntry,contentStore}=await diag.asyncRun('content rules module',()=>import('./content.js'));
const {PageRenderer}=await diag.asyncRun('Page module',()=>import('./page.js'));
const {AccessStore}=await diag.asyncRun('access module',()=>import('./access-store.js'));
const {AccessUI}=await diag.asyncRun('access UI module',()=>import('./access-ui.js'));
const {graphRoute,resolveAddress,beforeDoor,approach}=await diag.asyncRun('travel module',()=>import('./navigation.js'));
const {FastTravel}=await import('./fast-travel.js');
const {planRoute}=await import('./travel-plan.js');
const {Staff}=await import('./staff.js');const {StaffUI}=await import('./staff-ui.js');
const {Discovery,reachable}=await import('./discovery.js');
const {CommunityUI}=await import('./community-ui.js');
const {permission,roomTitle,personId}=await import('./permissions.js');
const {versionLabel}=await import('./audience.js');
const {doorPolicy}=await import('./admission.js');
const {LayerUI}=await import('./experience-ui.js');
const {BuildUI}=await import('./build-ui.js');
const {Builder}=await import('./builder.js');
const {BuilderStage}=await import('./builder-stage.js');
const {withBuilderRoom}=await import('./build-projection.js');
const {exhibitSpace}=await import('./interior-kit.js');
const {itemStyle}=await import('./item-style.js');
const {subscribeHostedSourceChanges}=await import('./source-catalog.js');
const {visibleEdge}=await diag.asyncRun('rules module',()=>import('./rules.js'));
const $=id=>document.getElementById(id);
const reducedQuery=matchMedia('(prefers-reduced-motion: reduce)');
const profiles=diag.run('profiles',()=>diag.accountContext?.profiles??new ProfileStore());
const {ArrivalRecords}=await import('./arrival-records.js');const {loadArrivalSeed}=await import('./arrival-seed.js');
profiles.arrivalRecords??=new ArrivalRecords(profiles.storage);await profiles.arrivalRecords.ready;const savedStarter=profiles.arrivalRecords.starter(profiles.activeId);if(savedStarter)loadArrivalSeed(savedStarter);
const access=diag.run('room access',()=>diag.accountContext?.access??new AccessStore());await diag.asyncRun('room receipts',()=>access.ready);
let previewState=null,compareWorld=null,previewRatio=null,buildUI,layerUI,discovery,communityUI,staffUI;const staff=new Staff(access);const firstVisit=!profiles.completed;let firstArrivalPending=firstVisit;
const previewLens=id=>access.lens({...structuredClone(profiles.profiles.find(p=>p.id===id)??profiles.active()),profileId:id,profileName:profiles.profiles.find(p=>p.id===id)?.name,preview:true,testMode:true});
const currentLens=()=>previewState?previewLens(previewState.left):access.lens(profiles.current());
let profileUI,page,pageOrigin,selectedRoom,accessUI,travel,waypoint=null,place=null,expiryTimer,waypointRouteCache=null;
let world,graphics,controls,ui,kind='studio',lens=diag.run('profile lens',()=>currentLens()),context={room:'studio'},transition=null,frame=0,lastTime=0,frames=0,period=0,fps=60,lastTune=0,lastContextUpdate=0,titlePosition=null,active=true,near=null,contextKey='studio';
let enteredView=null,viewStatus=null,draftBadge=null,findWork=null,findScope=null;
let stageCache=null,stageComparison=null,stageFraction=.5,stageRatio=null,visitDraftDirty=false;
const atlasRecords=profiles.atlasRecords;await profiles.grantReady;
const builder=new Builder({storage:profiles.storage,onPublish:refreshPublishedRoom,onDraft:refreshVisitDraft,atlasRecords});
const recoverBuilder=()=>builder.recover(lens,{arrivalRecords:profiles.arrivalRecords,loadArrivalSeed});
await recoverBuilder();
const startPrefs=lens.discovery??{},lastPlace=startPrefs.lastPlace,lastInterior=ROOMS[lastPlace?.room]?.layout.interior;
const savedPlace=lastInterior&&lastPlace.space!==lastInterior.scene?{...lastPlace,room:lastInterior.parent,space:ROOMS[lastPlace.room].layout.scene,position:lastInterior.frontage.arrival,facing:spatialArrival(lastPlace.room,'door').facing}:lastPlace;kind=firstVisit||startPrefs.startAt==='square'?'square':startPrefs.startAt==='last'&&savedPlace&&reachable(savedPlace.room,lens)?(savedPlace.space===ROOMS[savedPlace.room].layout.interior?.scene?savedPlace.space:ROOMS[savedPlace.room].layout.scene):'studio';context={room:kind==='square'?'square':kind==='history'?'tallahassee':'studio'};
const camera=diag.run('camera',()=>new THREE.PerspectiveCamera(innerHeight>innerWidth?67:61,innerWidth/innerHeight,.08,110));
let labels=null;
const raycaster=new THREE.Raycaster(),tapPoint=new THREE.Vector2();
function state(){return {kind,lens,context,profiles,access,travel,position:controls?.position,near,approvedRooms:[...(world?.granted??[])].map(id=>EDGES.find(e=>e.id===id)?.to)};}
function retainDoors(nextWorld){
 if(nextWorld.kind!==world?.kind)return;
 for(const id of world.granted){const edge=EDGES.find(e=>e.id===id);if(!edge)continue;const gate=visibleEdge(edge,lens),before=world.edgeObjects.find(e=>e.id===id)?.result;const signature=g=>JSON.stringify([g?.state,g?.type,g?.reasons,g?.admission?.minimum]);if(gate.state!=='hidden'&&!gate.admission?.blocked&&gate.rights?.canEnter&&signature(before)===signature(gate))nextWorld.granted.add(id);}
}
function visitWorld(scene){
 return new World(scene,lens,reducedQuery.matches,previewState?.diff?previewLens(previewState.right):null,
  {visitDrafts:builder.visitDrafts(scene,lens)});
}
function rebuild(next=kind,{keepDoors=false}={}){
  const hall=hallRoom(next);if(hall&&(visibleEdge(hallEntry(hall),lens).state==='hidden'||!permission(ROOMS[hall],lens).canEnter)){const landing=hallExteriorFallback(hall,lens);next=landing.scene;place=null;stopMedia();if(!lens.preview&&access.data.presence.some(p=>p.person===personId(lens)&&p.room===ROOMS[hall].id))access.leave(hall,lens).catch(error=>ui.toast(error.message));controls.teleport(...landing.position,landing.facing);}
  const nextWorld=diag.run(world?'scene rebuild':'first scene',()=>visitWorld(next));
  if(keepDoors)retainDoors(nextWorld);
  try{world?.dispose();}catch(error){diag.record('scene disposal',error,'The new scene remains available.');}
  world=nextWorld;kind=next;compareWorld?.dispose();compareWorld=null;graphics.comparison=null;if(previewState?.split){compareWorld=new World(next,previewLens(previewState.right),reducedQuery.matches);graphics.comparison={scene:compareWorld.scene,split:previewState.fraction};}graphics.renderer.shadowMap.needsUpdate=graphics.renderer.shadowMap.enabled;
  visitDraftDirty=false;
  if(!world.canStand(controls.position.x,controls.position.z)||(controls.flying&&!airPointAllowed(world,controls.flightScope,controls.position.toArray()))){controls.teleport(...(world.hall?ROOMS[world.hall].layout.interior.arrival.position:[0,SPAWN_Z]));ui.toast('Your lens changed this path. You’re back at a safe entrance.');}
  updateContext();near=world.nearest(controls.position.x,controls.position.z,controls.smoothYaw);ui.prompt(near);
}
function fadeTo(action){if(reducedQuery.matches){action();return;}transition={start:performance.now(),action,done:false};controls.resetInput();}
function changeScene(next){stopMedia();fadeTo(()=>{controls.teleport(0,SPAWN_Z);rebuild(next);ui.title(next);ui.toast(`Entered ${next==='history'?'History Quarter':next==='square'?'Town Square':'Makers Row'}`);});}
function lensChanged(){travel?.cancel();place=null;if(!previewState)profiles.preferences(lens);lens=currentLens();profileUI?.refresh();controls.resetInput();if(page&&!page.root.hidden)rebuild();else fadeTo(()=>rebuild());}
function arriveHome(id){const draft=profiles.arrivalRecords.starter(profiles.activeId),registered=loadArrivalSeed(draft),r=ROOMS[id];rebuild(registered.arrival.scene);for(const e of EDGES.filter(e=>e.to===id))world.granted.add(e.id);const a=registered.arrival,position=safeArrivalPosition(world,{...a,room:id,choice:'inside'});controls.teleport(...position,a.facing);place={id,scene:kind,x:position[0],z:position[1]};updateContext();rememberEntrance(true);}
async function applyProfile(arrival){await access.endVisits(lens);travel?.cancel();place=null;waypoint=null;const draft=profiles.arrivalRecords.starter(profiles.activeId);if(draft)loadArrivalSeed(draft);lens=currentLens();await recoverBuilder();controls?.resetInput();
 if(typeof arrival==='string'&&ROOMS[arrival]){firstArrivalPending=false;arriveHome(arrival);}else if(firstArrivalPending&&profiles.completed){firstArrivalPending=false;controls.teleport(0,6);rebuild('square');ui.title('square');}else if(ROOMS[context.room]?.arrivalSeed&&!permission(ROOMS[context.room],lens).canEnter){if(draft)arriveHome(draft.projection.rootPlaceId);else {controls.teleport(0,6);rebuild('square');}}else rebuild();
 if(lens.form==='page')setTimeout(()=>openPage(typeof arrival==='string'?arrival:context.room),0);profileUI?.refresh();expiryState=expirySignature();}

async function switchProfile(id){if(previewState||buildUI?.active)buildUI.exit();await profiles.switchProfile(id);await applyProfile();}
function crossDoor(edge){return startTravel(edge.interiorExit??edge.interior??edge.to,{choice:edge.interiorExit?'door':'inside',manual:true,words:true,auto:true,atlasTrip:false});}
function enter(edge){
  const result=visibleEdge(edge,lens);if(result.state==='hidden'||result.type==='window'||result.admission?.blocked)return;
  if(edge.interiorExit){crossDoor(edge);return;}
  if(edge.interior){crossDoor(edge);return;}
  if(edge.travel){travel.start(edge.to);return;}
  if(!result.rights?.canEnter)return;
  if(edge.readTarget){focusRoom(edge.readTarget,true);return;}
  if(edge.portal){crossDoor(edge);return;}
  if(edge.destination){changeScene(edge.destination);return;}
  world.granted.add(edge.id);
  const [x,z]=edge.position;
  let px=x,pz=z-1.05;if(edge.axis==='x'){px=x+1.05;pz=z;}
  if(world.canStand(px,pz))controls.teleport(px,pz,edge.axis==='x'?-Math.PI/2:0);
  ui.toast(result.oddness.length?`${ROOMS[edge.to].title} reads louder: ${result.oddness.join(', ')}`:`Entered ${ROOMS[edge.to].title}`);updateContext();
}
function selectId(id){
  const frost=frostSubject(id);if(frost){ui.peek(frost.room,frost.thing,frost.viewingPlace);return;}
  const halo=haloSubject(id);if(halo){staffUI.grantCard(halo.place,halo.agent);return;}
  mediaContext({mode:'3d',lens,scene:kind,position:controls.position});
  const recovered=pickedRecoveredHall(id,lens);if(recovered){ui.entrance(recovered.id);return;}
  if(id==='noticeboard'||id==='neighborhood-board'){communityUI.open('board');return;}if(id==='events-board'){communityUI.open('events');return;}if(id==='trails-kiosk'){communityUI.open('trails');return;}if(id==='guide'){staffUI.docent('guide');return;}if(id?.startsWith('staff:')){staffUI.open(id.split(':')[1]);return;}if(id?.startsWith('person:')){communityUI.open('people');return;}
  if(id?.startsWith('exhibit:')){const draft=world.draftSubjects.get(id);if(draft){openDraftThing(draft);return;}const subject=pickedThing(id,lens);if(!subject){ui.toast('This Thing is unavailable through your current Lens.');return;}ui.thing(subject.roomKey,subject.block.id);const node=ui.content.querySelector('[data-block-id="'+CSS.escape(subject.block.id)+'"]');if(subject.photo!==null)node?.querySelector('[data-value="'+subject.photo+'"]')?.click();else node?.querySelector('[data-kit-event="tap"]')?.click();return;}
  if(id?.startsWith('layer:')){const [,room,layer]=id.split(':');layerUI.peek(room,layer);return;}
  if(id?.startsWith('edge:')){const e=world.edgeObjects.find(e=>e.id===id.slice(5));if(e?.interior)ui.entrance(e.interior);else if(e?.interiorExit)enter(e);else if(e?.portal)startTravel(e.to);else if(e)ui.edge(e);}
  else if(id&&ROOMS[id]){selectedRoom=id;if(ROOMS[id]?.layout.interior&&kind!==ROOMS[id].layout.interior.scene)ui.entrance(id);else ui.info(id);}
}
function select(x,y){
  const label=labels?.pick(x,y);if(label){selectId(label);return;}
  tapPoint.set(x/innerWidth*2-1,-y/innerHeight*2+1);raycaster.setFromCamera(tapPoint,camera);
  const hits=raycaster.intersectObjects(world.pickables,false);
  for(const hit of hits){if(hit.distance>22)continue;const id=hit.object.userData.id??hit.object.userData.faceIds?.[hit.faceIndex]??hit.object.userData.ids?.[hit.instanceId];if(!id)continue;if(id==='wall')return;
    selectId(id);return;
  }
}
function updateContext(){
  if(place&&(place.scene!==kind||Math.hypot(place.x-controls.position.x,place.z-controls.position.z)>1.8||!permission(ROOMS[place.id],lens).canEnter))place=null;context=place?{room:place.id,...(world.hall?{inside:ROOMS[world.hall].title}:{})}:world.context(controls.position.x,controls.position.z);rememberEntrance();if(world.setStage(context.room))graphics.renderer.shadowMap.needsUpdate=graphics.renderer.shadowMap.enabled;ui.location(context);const label=doorPolicy(ROOMS[context.room],lens).filtered?'Filtered view · Things above your Lens are withheld':versionLabel(ROOMS[context.room],lens),badge=document.getElementById('audience-hud');if(badge){const hideBadge=!label||!!previewState;if(badge.hidden!==hideBadge)badge.hidden=hideBadge;if(badge.textContent!==label)badge.textContent=label;}
  if(context.room!==contextKey){contextKey=context.room;const name=ROOMS[context.room].title;if(profiles.completed&&!lens.preview&&!travel?.active&&!document.body.classList.contains('page-mode')&&permission(ROOMS[context.room],lens).canEnter){const raised=access.visitGrants.length;access.use(context.room,'enter',lens).then(()=>{if(raised!==access.visitGrants.length){lens=currentLens();rebuild(kind,{keepDoors:true});}}).catch(error=>ui.toast(error.message));access.recent(context.room,lens);}
    if(context.room==='market')ui.toast('Night Market reads louder than it says: Sensory amount 2 · graphicness 1.');else if(context.inside)ui.toast(world.hall?'Inside: '+context.inside:'Inside: Broadcast booth · host rules apply');else ui.toast(`Entered ${DISTRICT_NAME(context.room)}`);
  }
  if(draftBadge)draftBadge.hidden=!world.renderedRooms.some(room=>room.id===context.room&&room.draft);
  if(findWork&&(findScope?.world!==world||findScope?.room!==context.room||findScope?.lens!==lens)){
    findScope={world,room:context.room,lens};
    findWork.hidden=!permission(ROOMS[context.room],lens).owner||!publishedPiecesInWorld(world,context.room).length;
  }
}

function showPublishedWork(){
 const room=context.room;
 if(!permission(ROOMS[room],lens).owner)return;
 const choices=publishedPiecesInWorld(world,room);
 if(!choices.length)return;
 ui.open('builder-find',ROOMS[room].title,'Find my work');
 const list=document.createElement('ul');list.className='builder-find-list';
 for(const item of choices){
  const row=document.createElement('li'),button=document.createElement('button');
  button.textContent=item.title;
  button.onclick=()=>{
   const current=context.room===room&&permission(ROOMS[room],lens).owner&&publishedPiecesInWorld(world,room).find(piece=>piece.pieceId===item.pieceId);
   if(!current){ui.close();ui.toast('This work is outside your current view.');return;}
   if(current.kind==='hall')startTravel(current.placeId,{choice:'door',manual:true});
   else if(closePlan(room,current.blockId))offerCloser(room,current.blockId);
   else ui.thing(room,current.blockId);
  };
  row.append(button);list.append(row);
 }
 ui.content.replaceChildren(list);
}
function rememberEntrance(force=false){
 if(lens.preview)return;
 const key=personId(lens)+'|'+kind+'|'+context.room;
 if(force||enteredView?.key!==key)enteredView={key,room:context.room,scene:kind,position:controls.position.toArray(),yaw:controls.smoothYaw};
}
function viewpointScope(){return {room:context.room,scene:kind,holder:personId(lens),anchor:enteredView?[enteredView.position[0],enteredView.position[2]]:[controls.position.x,controls.position.z]};}
function moveWithin(scope,spot,{returning=false}={}){
 const valid=()=>personId(lens)===scope.holder&&context.room===scope.room&&kind===scope.scene&&world.canStand(spot.position[0],spot.position[2])&&(returning?!!entranceSpot(world,scope,{...enteredView,position:spot.position}):localSegment(world,scope,controls.position.toArray(),spot.position));
 if(!valid())throw new Error('That viewing spot is unavailable inside this Place. Nothing has moved.');
 ui.close();fadeTo(()=>{if(!valid()){ui.toast('The Place or path changed. Nothing has moved.');return;}controls.teleport(spot.position[0],spot.position[2],spot.yaw,spot.pitch);place={id:scope.room,scene:kind,x:spot.position[0],z:spot.position[2]};updateContext();});
}
function entranceRecord(){return enteredView?{...structuredClone(enteredView),holder:enteredView.key.split('|')[0]}:null;}
function returnEntrance(){
 if(previewState||buildUI?.active)buildUI.exit();
 if(!enteredView||enteredView.key!==personId(lens)+'|'+kind+'|'+context.room)return;
 travel?.cancel({quiet:true});document.querySelector('#startup-diagnostics:not([hidden]) [data-close]')?.click();
 if(page&&!page.root.hidden){page.returnEntrance();return;}
 for(const d of document.querySelectorAll('dialog[open]'))d.close();
 for(const root of document.querySelectorAll('.access-overlay:not([hidden])'))root.querySelector('[data-dialog-close]')?.click();
 const scope=viewpointScope(),spot=entranceSpot(world,scope,enteredView);
 if(!spot){ui.toast('Your recorded entrance is obstructed. No safe spot is available beside it. Nothing has moved.');return;}
 try{moveWithin(scope,spot,{returning:true});if(spot.adjusted)ui.toast('The entrance is obstructed; returning to clear ground beside it.');}catch(error){ui.toast(error.message);}
}
function holderContext(){return {profiles,room:context.room,position:controls.position,entrance:entranceRecord()};}
function goHome(){const found=resolveHolderDestination('my home',lens,holderContext());if(found.matches.length)startTravel(found.matches[0].room,{choice:'inside'});else ui.toast(found.message);}
function viewingSubject(roomKey,blockId){
 return world.draftSubjects.get('exhibit:'+roomKey+':'+blockId)??thingSubject(roomKey,blockId,lens);
}
function openDraftThing({roomKey,room,block}){
 ui.open('builder-thing','Draft · '+room.title,block.title);
 const note=document.createElement('p');note.textContent='Only you can see these draft changes.';
 const closer=document.createElement('button');closer.id='thing-closer';closer.textContent='See it up close';
 closer.disabled=!closePlan(roomKey,block.id);closer.onclick=()=>offerCloser(roomKey,block.id);
 ui.content.replaceChildren(note,closer);
}
function closePlan(roomKey,blockId){
 if(roomKey!==context.room||!viewingSubject(roomKey,blockId))return null;
 const frame=world.thingFrame(roomKey,blockId);if(!frame)return null;
 const scope=viewpointScope(),spot=viewingSpot(world,scope,frame,controls.position.toArray(),{fov:controls.normalFov,aspect:camera.aspect});return spot?{scope,spot,basis:JSON.stringify([frame.bounds,frame.facing,frame.face])}:null;
}
function offerCloser(roomKey,blockId){
 const subject=viewingSubject(roomKey,blockId),plan=closePlan(roomKey,blockId),holder=personId(lens);if(!subject||!plan){ui.toast('No clear viewing spot is available in this Place. You can still look closer with pinch or the mouse wheel.');return;}
 ui.open('viewpoint','Viewpoint inside '+subject.room.title,'See '+(subject.block.title??'this Thing')+' up close');
 ui.content.innerHTML='<section class="viewpoint-offer"><p>Move to a clear viewing spot in front of this Thing, inside the Place you have already entered. Your Lens stays in force.</p><button id="viewpoint-confirm" class="primary">Bring me to the viewing spot</button><button id="viewpoint-cancel">Stay here</button><p id="viewpoint-message" role="alert"></p></section>';
 $('viewpoint-cancel').onclick=()=>ui.close();$('viewpoint-confirm').onclick=()=>{try{const current=closePlan(roomKey,blockId);if(!current||current.basis!==plan.basis||personId(lens)!==holder||personId(lens)+'|'+kind+'|'+context.room!==enteredView?.key)throw new Error('The Thing, Place or Lens changed. Open its card again.');moveWithin(plan.scope,plan.spot);}catch(error){$('viewpoint-message').textContent=error.message;}};
}
function DISTRICT_NAME(id){return {square:'Town Square',studio:'Makers Row',commons:'the Commons',night:'After Dark',tallahassee:'History Quarter',capitol:'the Capitol grounds'}[id]??ROOMS[id].title;}
function loop(time){
  frame=requestAnimationFrame(loop);if(!active)return;
  const elapsed=(time-lastTime)/1000||.016,dt=Math.min(elapsed,.05);lastTime=time;
  if(builderStage.active){
    const comparison=graphics.comparison;
    try{
      graphics.comparison=stageComparison?{scene:stageComparison.scene,split:stageFraction}:null;
      builderStage.render(graphics,dt);
    }catch(error){endBuildStage();diag.record('Build stage',error,'Back to the published Place.');buildUI.exit();}
    finally{graphics.comparison=comparison;}
    if(labels&&!stageComparison&&builderStage.active)labels.update(builderStage.world,builderStage.camera);
    return;
  }
  let fade=0;if(transition){const p=(performance.now()-transition.start)/420;fade=p<.5?p*2:2-p*2;if(p>=.5&&!transition.done){transition.done=true;try{transition.action();}catch(error){diag.fallback('scene transition',error);return;}}if(p>=1){transition=null;fade=0;}}
  travel?.update(dt);updateWaypoint();
  try{controls.update(dt,world);}catch(error){diag.record('controls update',error,'Movement disabled; Page form remains available.');controls=staticControls();}
  if(!titlePosition)titlePosition=controls.position.clone();if(titlePosition.distanceTo(controls.position)>.12)ui.fadeTitle();
  try{world.update(time/1000,controls.position);compareWorld?.update(time/1000,controls.position);}catch(error){diag.fallback('scene update',error);return;}
  try{graphics.render(world.scene,camera,Math.max(0,fade));}catch(error){diag.fallback('frame render',error);return;}
  if(labels&&previewState?.split)labels.visible=[];else if(labels)try{labels.update(world,camera);}catch(error){diag.record('labels update',error,'Nameplates disabled; object selection and Page form remain available.');labels=null;$('world-labels')?.replaceChildren();}
  frames++;period+=elapsed;
  if(time-lastContextUpdate>=125){lastContextUpdate=time;mediaContext({mode:'3d',lens,scene:kind,position:controls.position});updateContext();if(!travel?.active&&!previewState)discovery?.progress({room:context.room,scene:kind,position:controls.position});const n=world.nearest(controls.position.x,controls.position.z,controls.smoothYaw);if(n?.id!==near?.id){near=n;ui.prompt(near);}}
  if(period>=1){refreshReminders();rememberPlace();fps=frames/period;ui.performance({fps,calls:graphics.calls,ratio:graphics.ratio,kind,level:graphics.status().label});if(time-lastTune>6000&&time>10000&&!ui.mode){graphics.adjust(fps);lastTune=time;}period=0;frames=0;}
}
function staticControls(){
  const position=new THREE.Vector3(0,1.88,SPAWN_Z);const fallback={position,smoothYaw:0,reduced:reducedQuery.matches,resetInput(){},update(){},apply(){camera.position.copy(position);camera.rotation.set(.065,0,0,'YXZ');},teleport(x,z,yaw=0){position.set(x,1.88,z);this.smoothYaw=yaw;camera.position.copy(position);camera.rotation.set(.065,yaw,0,'YXZ');}};fallback.apply();return fallback;
}
async function readingAge(age){if(!profiles.completed){await profiles.setup({name:'My reading visit',age,depth:'Standard',form:'page',display:'anonymous'});lens=currentLens();}return lens;}
function focusRoom(id,approved=false){
  const r=ROOMS[id];if(!r?.layout||roomEntry(id,lens,EDGES).state==='hidden')return;
  if(r.layout.interior){const landing=spatialArrival(id,'door');stopMedia();if(kind!==landing.scene)rebuild(landing.scene);try{controls.teleport(...safeArrivalPosition(world,landing),landing.facing);}catch(error){ui.toast(error.message);return;}place=null;selectedRoom=id;updateContext();return;}
  const edge=EDGES.find(e=>e.to===id);if(r.layout.scene!==kind){controls.teleport(0,SPAWN_Z);rebuild(r.layout.scene);}
  if(approved&&edge)world.granted.add(edge.id);
  const [x,z]=!permission(r,lens).canEnter&&edge?beforeDoor(edge):r.layout.approach??[r.layout.slot[0],r.layout.slot[1]+2];
  const facing=Math.atan2(x-r.layout.slot[0],z-r.layout.slot[1]),canEnter=permission(r,lens).canEnter;
  try{const position=safeArrivalPosition(world,{room:id,scene:kind,position:[x,z],facing,choice:canEnter?'inside':'door'});controls.teleport(...position,facing);}catch(error){ui.toast(error.message);return;}
  selectedRoom=id;place=canEnter?{id,scene:kind,x:controls.position.x,z:controls.position.z}:null;updateContext();
}
function readRoom(id,showCard=true){const result=roomEntry(id,lens,EDGES);if(result.state==='hidden')return;if(ROOMS[id].layout.interior){focusRoom(id);ui.entrance(id);return;}if(result.type==='door'&&result.state!=='private'){ui.edge({...EDGES.find(e=>e.to===id),id:'read-'+id,to:id,type:'door',readTarget:id});return;}focusRoom(id);if(showCard)ui.info(id);}
function resume3D(id){
  lens=currentLens();lens.form='3d';profiles.preferences(lens);page=null;
  if(id!==pageOrigin)focusRoom(id,true);
  active=true;lastTime=performance.now();cancelAnimationFrame(frame);frame=requestAnimationFrame(loop);diag.setMode(`3D · ${graphics.mode} · shadows ${graphics.renderer.shadowMap.enabled?'on':'off'}`);
}
function openPage(id=context.room){
  stopMedia();
  if(previewState||buildUI?.active)buildUI.exit();travel?.cancel();ui.close();controls.resetInput();active=false;cancelAnimationFrame(frame);transition=null;pageOrigin=context.room;page?.close();lens.form='page';profiles.preferences(lens);
  page=new PageRenderer({builder,lens,room:id,originRoom:context.room,access,profiles,onAccessChange:refreshAccess,diagnostics:diag,approvedRooms:[context.room,...state().approvedRooms],onAgeChange:readingAge,onVisit:next=>{selectedRoom=next;},onLensChange:next=>{lens=next;profiles.preferences(lens);rebuild();profileUI?.refresh();},on3D:resume3D,onEntrance:returnEntrance,visitContext:holderContext});
  page.open(id);diag.setMode('Page form');if(diag.params.has('test'))window.__atlasPage=page;
}
diag.pageState=()=>({lens,room:context.room,access,profiles,approvedRooms:[context.room,...state().approvedRooms],onAgeChange:readingAge,onLensChange:next=>{lens=next;profiles.preferences(lens);}});
diag.stop3D=()=>{clearInterval(expiryTimer);travel?.cancel();diag.threeFailed=true;active=false;cancelAnimationFrame(frame);try{controls?.resetInput();}catch{}};
graphics=diag.run('renderer',()=>new Renderer($('world'),{diagnostics:diag,safe:diag.safe}));
const builderStage=new BuilderStage({canvas:$('world'),onSelect:id=>buildUI.selectPiece(id),
  canPlace:()=>buildUI.placing,onPlace:position=>buildUI.placeAt(position)});
try{diag.run('shadows',()=>graphics.setupShadows(!diag.safe));}catch(error){graphics.setupShadows(false);diag.recovered('shadows','Shadows disabled.');}
graphics.initPost();
diag.onFullQuality=()=>{try{diag.safe=false;const url=new URL(location.href);url.searchParams.delete('safe');history.replaceState(null,'',url);graphics.retryFull(world.scene,camera);diag.setMode(`3D · ${graphics.mode} · shadows ${graphics.renderer.shadowMap.enabled?'on':'off'}`);}catch(error){diag.fallback('quality retry',error);}};
ui=diag.run('UI',()=>new UI({state,hud,revealsChanged:()=>{lens=currentLens();rebuild();},diagnostics:diag,entrance:returnEntrance,closer:offerCloser,canCloser:(room,block)=>!!closePlan(room,block),discover:section=>communityUI.open(section),staff:id=>staffUI.open(id??context.room),panelClosed:mode=>{if(mode==='travel'&&travel?.session&&!travel.active)travel.cancel({quiet:true});},openBuild:()=>buildUI.open(),peekLayer:(room,layer)=>layerUI.peek(room,layer),experienceChanged,pause:()=>controls?.resetInput(),lensChanged,enter,crossDoor,openPage,readRoom,accessRoom:id=>accessUI.open(id),readings:ref=>accessUI.standingUI.open(ref),actorRecord:id=>accessUI.standingUI.actor(id),travel:id=>startTravel(id),cancelTravel:()=>{travel.cancel();waypoint=null;updateWaypoint();},waypoint:id=>setWaypoint(id),address:goAddress,home:goHome,openProfiles:()=>profileUI.switcher(),panelChanged:()=>profileUI?.refresh()}));
try{controls=diag.run('controls',()=>new Controls($('world'),camera,$('joystick'),select,()=>!ui.mode&&!transition&&active&&!travel?.active&&!builderStage.active,{scope:viewpointScope,message:t=>ui.toast(t,{key:'movement',immediate:true,duration:4500}),status:s=>viewStatus?.(s)}));}catch(error){controls=staticControls();diag.recovered('controls','Movement disabled; switch to Page form to browse.');}
if(controls.land)viewStatus=visitorHUD(controls,()=>world);
mountReturnControl(returnEntrance,{visible:()=>profiles.completed&&!firstArrivalPending&&!!enteredView});
const atlasUI=new AtlasUI(ui,{lens:()=>lens,room:()=>context.room,holderContext,entrance:returnEntrance,discovery:()=>discovery,tripDetails:(id,choice)=>tripDetails(context.room,id,lens,kind,choice),trip:(id,options)=>{if(!travel.start(id,options))throw new Error('This trip is no longer available.');return {status:'preflight started'};},inspector:()=>ui.lens(),applyLighting:async(key,preset,refs)=>{const result=await access.lighting(key,preset,lens,refs);lens=currentLens();world.lens=lens;updateContext();return result;},applyLens:async(changes,refs)=>{const result=await profiles.applyLensProposal(changes,refs);lens=currentLens();lensChanged();return result;}},{records:atlasRecords});ui.api.askAtlas=()=>atlasUI.open();atlasUI.mountStatus(document.querySelector('.location-stack'));
profileUI=diag.run('profile UI',()=>new ProfileUI(ui,profiles,{askAtlas:()=>atlasUI.open(),state,apply:applyProfile,switchProfile,staff,override:async changes=>{profiles.setOverride(changes);await applyProfile();}}));
try{labels=diag.run('labels',()=>new WorldLabels($('world-labels')));}catch(error){diag.recovered('labels','Nameplates disabled; object selection remains available.');}
rebuild();controls.apply();if(savedStarter&&startPrefs.startAt!=='square'&&!(startPrefs.startAt==='last'&&savedPlace&&reachable(savedPlace.room,lens)))arriveHome(savedStarter.projection.rootPlaceId);
if(!firstVisit&&startPrefs.startAt==='last'&&savedPlace&&reachable(savedPlace.room,lens)&&Array.isArray(savedPlace.position)&&savedPlace.position.length===2&&savedPlace.position.every(Number.isFinite)&&world.canStand(...savedPlace.position)){controls.teleport(...savedPlace.position,Number(savedPlace.facing)||0);place=ROOMS[savedPlace.room].layout.interior&&kind!==ROOMS[savedPlace.room].layout.interior.scene?null:{id:savedPlace.room,scene:kind,x:savedPlace.position[0],z:savedPlace.position[1]};updateContext();}
accessUI=new AccessUI(ui,access,{state,changed:refreshAccess});
layerUI=new LayerUI(ui,access,{state,changed:experienceChanged});
buildUI=new BuildUI(ui,profiles,{hud,builder,previewLens,stage:showBuildStage,endStage:endBuildStage,
  sourceChanged:refreshPublishedRoom,pickBuildPosition:position=>builderStage.pickPosition(position),
  apply:applyPreview,exit:exitPreview,split:value=>{stageFraction=value;if(previewState)previewState.fraction=value;if(graphics.comparison)graphics.comparison.split=value;},
  lenses:()=>({left:currentLens(),right:previewLens(previewState?.right??'seed-child')})});
subscribeHostedSourceChanges(refreshBuiltScene);
for(const [id,open] of [['profile-chip',()=>profileUI.switcher()],['test-button',()=>profileUI.testPanel()],['test-banner',()=>profileUI.testPanel()]])$(id).onclick=()=>{if(previewState||buildUI.active)buildUI.exit();open();};
const audienceBadge=document.createElement('aside');audienceBadge.id='audience-hud';audienceBadge.hidden=true;hud.mount(audienceBadge,30);
draftBadge=document.createElement('aside');draftBadge.id='builder-visit-draft';draftBadge.className='builder-visit-draft';draftBadge.textContent='Draft · Only you can see these changes';draftBadge.hidden=true;
findWork=document.createElement('button');findWork.id='builder-find-work';findWork.className='glass';findWork.textContent='Find my work';findWork.hidden=true;findWork.onclick=showPublishedWork;
document.querySelector('.location-stack').append(draftBadge,findWork);updateContext();
function experienceChanged(next){if(next.preview){ui.toast('Exit Preview as to save changes.');return;}profiles.preferences(next);lens=currentLens();rebuild();profileUI.refresh();}
function applyPreview(config){travel?.cancel();place=null;waypoint=null;previewState=config;lens=currentLens();if(config.split){if(previewRatio===null)previewRatio=graphics.ratio;graphics.ratio=Math.min(graphics.ratio,1);graphics.resize();}else if(previewRatio!==null){graphics.ratio=previewRatio;previewRatio=null;graphics.resize();}controls.resetInput();rebuild();profileUI.refresh();}
function exitPreview(){previewState=null;place=null;lens=currentLens();if(previewRatio!==null){graphics.ratio=previewRatio;previewRatio=null;graphics.resize();}controls.resetInput();rebuild();profileUI.refresh();}
function showBuildStage({roomKey,draft,selectedId,camera:mode,preview,lens:ownerLens,mapping}){
 const sceneKey=JSON.stringify([roomKey,draft.pieces,preview?.assessment?.receipt?.id,preview?.assessment?.checks.shown,preview?.blocked,preview?.split,preview?.diff,mapping?.sourceId]);
 if(sceneKey!==stageCache?.key){
  if(!builderStage.active){travel?.cancel();transition=null;controls.resetInput();stopMedia();}
  const room=builder.roomFor(roomKey,ownerLens,draft),scene=room.layout.interior?.scene??room.layout.scene;
  const left=preview?.left??ownerLens;
  const layout={...room.layout.interior,...exhibitSpace(room,itemStyle(room,left).scale)};
  const structures=room.draftStructures;
  const allowed=preview?new Set(preview.assessment.checks.shown):null;
  const next=preview?.blocked?{scene:new THREE.Scene(),labels:[],dispose(){}}:
    withBuilderRoom(roomKey,room,()=>new World(scene,left,reducedQuery.matches,
      preview?.diff?preview.right:null,{roomKey,editing:!preview,mapping,allowed,structures}));
  if(preview?.blocked)next.scene.background=new THREE.Color('#172739');
  stageComparison?.dispose();stageComparison=null;
  if(preview?.split){
   const allowed=new Set(builder.inspect(roomKey,room,preview.right).shown);
   stageComparison=withBuilderRoom(roomKey,room,()=>new World(scene,preview.right,reducedQuery.matches,null,{roomKey,allowed,structures}));
  }
  stageFraction=preview?.fraction??.5;
  if(stageComparison&&stageRatio===null){stageRatio=graphics.ratio;graphics.ratio=Math.min(graphics.ratio,1);graphics.resize();}
  if(!stageComparison&&stageRatio!==null){graphics.ratio=stageRatio;stageRatio=null;graphics.resize();}
  const focus=allowed&&!preview.blocked?draft.pieces.filter(piece=>allowed.has(piece.block.id)):[];
  stageCache={key:sceneKey,world:next,layout,focus};
 }
 builderStage.show({world:stageCache.world,layout:stageCache.layout,roomKey,pieces:draft.pieces,selectedId,camera:mode,
  preview:!!preview,focus:stageCache.focus,audience:preview?.left?.profileId});
}
function endBuildStage(){
 if(!builderStage.active)return;
 builderStage.clear();stageComparison?.dispose();stageComparison=null;stageCache=null;
 if(stageRatio!==null){graphics.ratio=stageRatio;stageRatio=null;graphics.resize();}
 if(visitDraftDirty)rebuild(kind,{keepDoors:true});
 graphics.renderer.shadowMap.needsUpdate=graphics.renderer.shadowMap.enabled;controls.apply();
}
function refreshBuiltScene(roomKey){
 const room=ROOMS[roomKey];
 if(room&&(room.layout.scene===kind||room.layout.interior?.scene===kind)&&!travel?.active){
  rebuild(kind,{keepDoors:true});
 }
 if(builderStage.active&&builderStage.roomKey===roomKey){stageCache=null;buildUI.renderStage();}
}
function refreshVisitDraft(roomKey){
 const room=ROOMS[roomKey];
 if(!world||travel?.active||kind!==(room?.layout.interior?.scene??room?.layout.scene))return;
 if(builderStage.active){visitDraftDirty=true;return;}
 try{rebuild(kind,{keepDoors:true});}catch(error){diag.record('Draft view',error,'Reopen the Place to refresh its draft.');}
}
function refreshPublishedRoom(roomKey){
 refreshBuiltScene(roomKey);
 contentStore.emit(roomKey);
}
travel=new FastTravel(ui,access,{authorize:s=>{if(s.atlasTrip)atlasUI.records.require(lens,'travel','edit');},attendance:()=>atlasUI.attendance(),hud,lens:()=>lens,room:()=>context.room,space:()=>kind,controls:()=>controls,reduced:()=>reducedQuery.matches,access:id=>accessUI.open(id),prepareArrival,land:landArrival,arrived:(id,arrival)=>{atlasUI.arrived(id,arrival);access.recent(id,lens);lens=currentLens();rebuild(kind,{keepDoors:true});updateContext();}});
function arrivalWorld(arrival,route,confirmed){
 const next=visitWorld(arrival.scene);retainDoors(next);for(const e of EDGES)if(e.scene===arrival.scene&&confirmed.has(e.id))next.granted.add(e.id);
 for(const e of route)if(e.scene===arrival.scene&&(confirmed.has(e.id)||!doorAgreement(e,lens).required))next.granted.add(e.originalId??e.id);
 return next;
}
function prepareArrival(arrival,route,confirmed){const next=arrivalWorld(arrival,route,confirmed);try{const position=safeArrivalPosition(next,arrival);return {...arrival,position,...(position.some((v,i)=>v!==arrival.position[i])?{adjustedFrom:arrival.position}:{})};}finally{next.dispose();}}
function landArrival(arrival,route,confirmed){
 const next=arrivalWorld(arrival,route,confirmed);try{const clear=safeArrivalPosition(next,arrival);if(clear.some((v,i)=>v!==arrival.position[i]))throw new Error('The arrival spot changed. Review the crossing again.');}catch(error){next.dispose();throw error;}
 stopMedia();world.dispose();world=next;kind=arrival.scene;compareWorld?.dispose();compareWorld=null;graphics.comparison=null;graphics.renderer.shadowMap.needsUpdate=graphics.renderer.shadowMap.enabled;controls.teleport(...arrival.position,arrival.facing);place=arrival.contextRoom?null:{id:arrival.room,scene:kind,x:arrival.position[0],z:arrival.position[1]};near=world.nearest(controls.position.x,controls.position.z,controls.smoothYaw);ui.prompt(near);ui.fadeTitle();updateContext();rememberEntrance(true);
}
discovery=new Discovery(profiles,access,{builder,lens:()=>lens,changed:()=>{lens=currentLens();world.lens=lens;},waypoint:setWaypoint,clearWaypoint:()=>{waypoint=null;updateWaypoint();},message:(t)=>ui.toast(t),finished:()=>communityUI.open('trail')});
communityUI=new CommunityUI(ui,discovery,{inbox:()=>staffUI.inbox(),staff:()=>staff,readings:ref=>accessUI.standingUI.open(ref),room:()=>context.room,travel:startTravel,waypoint:setWaypoint,page:openPage,layer:(room,id)=>layerUI.peek(room,id),reminders:refreshReminders});
staffUI=new StaffUI(ui,staff,{source:(room,id)=>id==='place-overview'?ui.info(room):ui.thing(room,id),discovery:()=>communityUI.open('search'),lens:()=>lens,room:()=>context.room,changed:refreshAccess,receipts:id=>accessUI.open(id),trail:id=>discovery.startTrail(id)});
staff.seed().then(()=>refreshAccess()).catch(error=>ui.toast(error.message));
const eventChip=document.createElement('aside');eventChip.id='event-reminder';eventChip.hidden=true;hud.mount(eventChip,55);let reminderSignature='',lastRemember=0;
function refreshReminders(){if(!discovery||!eventChip)return;const event=discovery.reminders()[0],sig=event?lens.profileId+':'+event.id:'';if(sig===reminderSignature)return;reminderSignature=sig;eventChip.hidden=!event;if(!event)return;eventChip.replaceChildren();const text=document.createElement('span');text.textContent='Event starting · '+event.title;const open=document.createElement('button');open.textContent='View';open.onclick=()=>communityUI.open('events');const dismiss=document.createElement('button');dismiss.textContent='Dismiss';dismiss.onclick=()=>{discovery.save({dismissed:[...discovery.prefs().dismissed,event.id]});refreshReminders();};eventChip.append(text,open,dismiss);if(!discovery.notified.has(sig)){discovery.notified.add(sig);ui.toast('Your sample event is happening now.',{duration:6000,label:'View',action:()=>communityUI.open('events')});}}
function rememberPlace(force=false){if(!profiles.completed||lens.preview||travel?.active||ui.mode&&!force||!force&&performance.now()-lastRemember<5000)return;lastRemember=performance.now();const previous=discovery?.prefs().lastPlace,position=[controls.position.x,controls.position.z];if(discovery&&(!previous||previous.room!==context.room||previous.space!==kind||Math.hypot(previous.position?.[0]-position[0],previous.position?.[1]-position[1])>.2))discovery.remember({room:context.room,space:kind,position,facing:controls.smoothYaw});}
window.addEventListener('pagehide',()=>rememberPlace(true));
const compass=document.createElement('aside');compass.id='compass';compass.hidden=true;compass.innerHTML='<span data-bearing>↑</span><button data-status></button><button data-trail-progress hidden>Trail choices</button><button data-cancel>Clear</button>';hud.mount(compass,60,{persistent:true});compass.querySelector('[data-trail-progress]').onclick=()=>communityUI.open('trail');compass.querySelector('[data-cancel]').onclick=()=>{travel.cancel();waypoint=null;world.setWaypoint(null);compass.hidden=true;ui.close();};compass.querySelector('[data-status]').onclick=()=>{if(waypoint)startTravel(waypoint);};
let expiryState=expirySignature();expiryTimer=setInterval(()=>{const next=expirySignature();if(next!==expiryState){expiryState=next;refreshAccess();ui.toast('Access changed or expired; the scene has been checked again.');}},1000);
function expirySignature(){return access.visitGrants.map(g=>g.id+':'+g.state+':'+!!(g.expires&&Date.parse(g.expires)<=Date.now())).join('|')+'#'+access.data.grants.map(g=>g.id+':'+!!g.revokedAt+':'+!!(g.expires&&Date.parse(g.expires)<=Date.now())).join('|');}
function refreshAccess({preserveAccess=false}={}){lens=currentLens();if(place&&(!ROOMS[place.id]||!permission(ROOMS[place.id],lens).canEnter))place=null;if(world)rebuild(kind,{keepDoors:true});if(buildUI?.previewState)stageCache=null;buildUI?.accessChanged?.();if(page){page.lens=lens;page.render(true);}if(ui.mode==='info')ui.info(ui.infoId,true);if(ui.mode==='atlas')ui.renderAtlas();if(ui.mode==='layer')ui.close();if(!preserveAccess&&ui.mode==='access'&&accessUI.currentRoom){if(permission(ROOMS[accessUI.currentRoom],lens).visible)accessUI.open(accessUI.currentRoom);else ui.close();}profileUI?.refresh();expiryState=expirySignature();}
function setWaypoint(id){if(planRoute(context.room,id,lens)===null||!permission(ROOMS[id],lens).canLook){ui.toast('No permitted route for a waypoint.');return;}waypoint=id;ui.fadeTitle();updateWaypoint();}
function startTravel(id,options){ui.close();if(previewState||buildUI?.active)buildUI.exit();if(page){page.close();resume3D(pageOrigin);}if(!options?.words&&!options?.manual&&atlasUI.attendance().attending)return atlasUI.offerTrip(id,{choice:options?.choice??'inside'});return travel.start(id,options);}
function goAddress(value){const result=manualDestination(value,lens,context.room);if(!result.ok)return result;return startTravel(result.id,{manual:true})?result:{ok:false,message:'This route is no longer available. Nothing has been crossed.'};}
function updateWaypoint(){
 const panel=document.getElementById('compass');if(!panel||!world)return;const target=waypoint;
 if(!target||!permission(ROOMS[target],lens).visible||roomEntry(target,lens,EDGES).state==='hidden'){if(!panel.hidden)panel.hidden=true;world.setWaypoint(null);return;}
 const cache=waypointRouteCache;const route=cache?.from===context.room&&cache?.to===target&&cache?.lens===lens?cache.route:planRoute(context.room,target,lens);waypointRouteCache={from:context.room,to:target,lens,route};if(route===null){if(!panel.hidden)panel.hidden=true;world.setWaypoint(null);waypoint=null;return;}
 const hall=hallRoom(kind),interior=ROOMS[target].layout.interior;let point=hall===target?interior.arrival.position:interior?interior.frontage.arrival:approach(ROOMS[target]),via='';if(hall&&hall!==target){point=hallExit(hall).before;via=' · hall exit';}else if(ROOMS[target].layout.scene!==kind&&hall!==target){const door=route.find(e=>e.destination);if(door){point=beforeDoor(door);via=' · next doorway';}}

 world.setWaypoint(point);const dx=point[0]-controls.position.x,dz=point[1]-controls.position.z,bearing=Math.atan2(-dx,-dz)-controls.smoothYaw;if(panel.hidden)panel.hidden=false;panel.querySelector('[data-bearing]').style.transform=`rotate(${-bearing*180/Math.PI}deg)`;const trailProgress=discovery?.prefs().trail;const statusText=`${trailProgress?.active?'Trail '+(trailProgress.index+1):'Waypoint'} · ${roomTitle(ROOMS[target],lens)} · ${Math.round(Math.hypot(dx,dz))} m${via}`;panel.querySelector('[data-trail-progress]').hidden=!trailProgress?.active;const status=panel.querySelector('[data-status]');if(status.textContent!==statusText)status.textContent=statusText;const cancelText='Clear',cancel=panel.querySelector('[data-cancel]');if(cancel.textContent!==cancelText)cancel.textContent=cancelText;
}

diag.run('first scene update',()=>world.update(0));
diag.run('first render',()=>graphics.render(world.scene,camera));
if(labels)try{diag.run('first label pass',()=>labels.update(world,camera));}catch(error){labels=null;$('world-labels')?.replaceChildren();diag.recovered('first label pass','Nameplates disabled; object selection remains available.');}
try{diag.run('scene HUD',()=>ui.title(kind));}catch(error){diag.recovered('scene HUD','Decorative scene title unavailable; the scene remains usable.');}
window.addEventListener('resize',()=>{try{controls.resetInput();camera.aspect=innerWidth/innerHeight;camera.fov=innerHeight>innerWidth?67:61;if(controls.normalFov){controls.normalFov=camera.fov;controls.zoomTarget=camera.fov;}camera.updateProjectionMatrix();graphics.resize();if(ui.mode==='atlas')ui.renderAtlas(true);}catch(error){diag.fallback('resize',error);}});
reducedQuery.addEventListener('change',()=>{try{controls.reduced=reducedQuery.matches;rebuild();}catch(error){diag.fallback('reduced-motion update',error);}});
document.addEventListener('visibilitychange',()=>{active=!document.hidden&&!document.body.classList.contains('page-mode');controls.resetInput();lastTime=performance.now();frames=0;period=0;});
$('world').addEventListener('webglcontextlost',event=>{event.preventDefault();diag.fallback('graphics context lost',new Error('The browser reported a lost graphics context after initialization.'));});
$('loading').classList.add('done');requestAnimationFrame(loop);
await diag.asyncRun('profile initialization',()=>profiles.ready);if(diag.threeFailed)return;
if(!profiles.completed)diag.run('first-run UI',()=>profileUI.setup());else {profileUI.refresh();if(profiles.starterNotice)ui.toast(profiles.starterNotice,{duration:12000});}
diag.setMode(`3D · ${graphics.mode} · shadows ${graphics.renderer.shadowMap.enabled?'on':'off'}`);
window.atlasStatus=()=>({mode:document.body.classList.contains('page-mode')?'page':'3d',renderMode:graphics.mode,shadows:graphics.renderer.shadowMap.enabled,safe:diag.safe,scene:kind,room:page?.room??context.room,fps:Math.round(fps),drawCalls:graphics.calls,dpr:graphics.ratio,triangles:graphics.renderer.info.render.triangles,position:{x:controls.position.x,z:controls.position.z},reducedMotion:reducedQuery.matches});
if(diag.params.get('form')==='3d'){lens.form='3d';profiles.preferences(lens);}
if(profiles.completed&&lens.form==='page')openPage(context.room);
const initialRoom=diag.params.get('room');if(initialRoom&&ROOMS[initialRoom]&&profiles.completed&&initialRoom!==context.room)readRoom(initialRoom,false);
const invite=diag.params.get('invite');if(invite){const g=access.data.grants.find(g=>g.id===invite&&g.kind==='invite'&&g.to.person===lens.profileId&&!g.revokedAt&&(!g.expires||Date.parse(g.expires)>Date.now()));const id=g&&Object.keys(ROOMS).find(id=>ROOMS[id].id===g.room);if(id)startTravel(id);else ui.toast('This local invite is missing, expired, or addressed to another profile.');}
if(new URLSearchParams(location.search).has('test')){
  window.__atlas={readings:ref=>accessUI.standingUI.open(ref),atlas:atlasUI,staff,staffUI,discovery,community:communityUI,travel,access,build:buildUI,buildScene:()=>builderStage.world?.scene,compare:()=>compareWorld?.scene,go:startTravel,waypoint:setWaypoint,state:()=>({kind,context,lens:structuredClone(lens),profiles:profiles.profiles.map(p=>({id:p.id,name:p.name,seed:p.seed})),activeProfile:profiles.activeId,testActive:profiles.testActive(),receiptCount:profiles.entries.length,position:controls.position.clone(),viewpoint:{ready:controls.canMove?.(),fov:camera.fov,direction:camera.getWorldDirection(new THREE.Vector3()).toArray(),normalFov:controls.normalFov,flying:controls.flying,entrance:structuredClone(enteredView)},edges:world.edgeObjects.map(e=>({id:e.id,result:e.result})),...window.atlasStatus(),position:controls.position.clone()}),position:(x,z,yaw=0)=>{controls.teleport(x,z,yaw);updateContext();},canStand:(x,z)=>world.canStand(x,z),viewpoint:{entry:entranceRecord,frame:(room,block)=>world.thingFrame(room,block),plan:closePlan,entrance:returnEntrance},pick:selectId,close:()=>ui.close(),changeScene,scene:()=>world.scene};
}
}
