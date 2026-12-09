import {Diagnostics} from './diagnostics.js';
import {bootAccountEntry,holdAccountWorld} from './account-entry.js';
import {setSourceContext} from './source-context.js';
const diagnostics=new Diagnostics();
window.atlasDiagnostics=()=>diagnostics.payload();
window.atlasStatus=()=>({mode:diagnostics.mode,safe:diagnostics.safe,errors:diagnostics.errors.length});
let openingPage=false,page;
diagnostics.fallback=async(step,error)=>{
  if(diagnostics.accountBlocked)return;
  if(error)diagnostics.record(step,error,'Continuing in Page form');
  diagnostics.stop3D?.();
  if(openingPage)return;openingPage=true;
  try{
    const {openFallbackPage}=await diagnostics.asyncRun('Page module',()=>import('./page.js'));
    page?.close();page=diagnostics.run('Page renderer',()=>openFallbackPage({...diagnostics.pageState?.(),diagnostics}));
    diagnostics.setMode('Page form');if(error)diagnostics.recovered(step,'Page form is available');
    window.atlasStatus=()=>({mode:'page',safe:diagnostics.safe,room:page.room,errors:diagnostics.errors.length});
    if(diagnostics.params.has('test'))window.__atlasPage=page;
  }catch(pageError){diagnostics.record('Page fallback',pageError,'Read or copy diagnostics; reload to retry.');document.getElementById('loading')?.classList.add('done');}
  finally{openingPage=false;}
};
window.addEventListener('error',event=>{if(event.error)diagnostics.fallback(`uncaught error (${diagnostics.current})`,event.error);});
window.addEventListener('unhandledrejection',event=>diagnostics.fallback(`unhandled rejection (${diagnostics.current})`,event.reason));
let worldStart;
function startWorld(context=null){
 if(worldStart)return worldStart;
 diagnostics.accountContext=context;
 const account={context};
 worldStart=(async()=>{
  const {HUD}=await import('./hud.js');if(!window.atlasHud)new HUD();
  if(diagnostics.params.has('page')){
    try{
      const {ProfileStore}=await diagnostics.asyncRun('Page profiles module',()=>import('./profiles.js'));const profiles=diagnostics.run('Page profiles',()=>account.context?.profiles??new ProfileStore());await profiles.ready;const {AccessStore}=await import('./access-store.js');const access=account.context?.access??new AccessStore();await access.ready;const {ArrivalRecords}=await import('./arrival-records.js');const {loadArrivalSeed}=await import('./arrival-seed.js');profiles.arrivalRecords??=new ArrivalRecords(profiles.storage);await profiles.arrivalRecords.ready;const starter=profiles.arrivalRecords.starter(profiles.activeId);if(starter)loadArrivalSeed(starter);
      const {Builder}=await import('./builder.js');
      const builder=new Builder({storage:profiles.storage,atlasRecords:profiles.atlasRecords});await builder.recover(access.lens(profiles.current()),{arrivalRecords:profiles.arrivalRecords,loadArrivalSeed});
      diagnostics.pageState=()=>({access,profiles,builder,lens:access.lens(profiles.current()),room:diagnostics.params.get('room')??profiles.active()?.homePlaceId??'studio',approvedRooms:profiles.active()?.homePlaceId?[profiles.active().homePlaceId]:[],onLensChange:lens=>profiles.preferences(lens),onAgeChange:async age=>{if(!profiles.completed&&!profiles.session)await profiles.setup({name:'My reading visit',age,depth:'Standard',form:'page',display:'real'});return profiles.current();}});
    }catch(error){if(account.context){holdAccountWorld(error);throw error;}diagnostics.record('Page profiles',error,'Reading without saved profiles.');}
    await diagnostics.fallback('Page URL selected');
  }else{
    const {startAtlas}=await diagnostics.asyncRun('runtime module',()=>import('./runtime.js'));
    await startAtlas(diagnostics);
  }
  })().catch(async error=>{if(diagnostics.accountContext)holdAccountWorld(error);else await diagnostics.fallback(diagnostics.current,error);});
 return worldStart;
}
try{
 const account=await bootAccountEntry(diagnostics,{enterEntrance:async context=>{
  // An explicit local entry starts in a fresh/local world, never by adapting
  // a mounted account catalog back to the anonymous source holder.
  if(!context)setSourceContext({mode:'local'});
  await startWorld(context);
  const back=document.getElementById('navigation-return');if(back&&!back.hidden)back.click();
 }});
 if(!account.held)await startWorld(account.context??null);
}catch(error){await diagnostics.fallback(diagnostics.current,error);}
