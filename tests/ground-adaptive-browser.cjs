// Normal application loop, real keyboard walking, adaptive tuning left ON.
const {chromium}=require(process.env.ATLAS_PLAYWRIGHT_MODULE||'/opt/codex/cua_node/lib/node_modules/playwright-core');
const fs=require('node:fs/promises'),assert=require('node:assert/strict');
const base=process.env.ATLAS_URL||'http://127.0.0.1:8014/',label=process.env.ATLAS_WALK_LABEL||'after';
(async()=>{
 const {ProfileStore}=await import('../src/profiles.js'),{DIMENSIONS}=await import('../src/data.js'),storage=new Map();
 const profiles=new ProfileStore(()=>({getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)}));
 await profiles.setup({name:'Synthetic ground walk',age:34,preset:'Custom',limits:Object.fromEntries(DIMENSIONS.map(([k])=>[k,{amount:1,graphicness:1}]))});
 const browser=await chromium.launch({executablePath:'/usr/bin/chromium',args:['--no-sandbox','--enable-unsafe-swiftshader']});
 const evidence={label,viewport:{width:393,height:852},deviceScaleFactor:2.75,walks:{},note:'Actual app loop and keyboard input, adaptive tuning ON. Synthetic local profile, no live model calls. Software renderer; not physical phone fps.'};
 try{
  for(const [name,scene,position] of [['square','square',[.25,8,0]],['commons','studio',[14.2,1.1,-Math.PI/2]]]){
   const page=await browser.newPage({viewport:evidence.viewport,deviceScaleFactor:2.75}),errors=[];
   page.on('pageerror',e=>errors.push(e.message));
   await page.addInitScript(items=>{for(const [k,v] of items)localStorage.setItem(k,v);},[...storage]);
   await page.goto(base+'?test&ai=local');await page.waitForFunction(()=>window.__atlas);
   await page.evaluate(async scene=>{
    const {Renderer}=await import('./src/renderer.js'),original=Renderer.prototype.adjust;
    window.groundAudit=[];Renderer.prototype.adjust=function(fps){const before=this.ratio;original.call(this,fps);groundAudit.push({time:performance.now(),phase:window.groundPhase??'setup',fps,before,after:this.ratio});};
    __atlas.changeScene(scene);
   },scene);
   await page.waitForFunction(scene=>__atlas.state().kind===scene,scene);
   await page.evaluate(position=>{__atlas.position(...position);__atlas.close();},position);
   const samples=[];
   for(const [phase,key] of [['rest',null],['walk-forward','w'],['walk-back','s'],['rest-after',null]]){
    await page.evaluate(phase=>window.groundPhase=phase,phase);if(key)await page.keyboard.down(key);
    for(let i=0;i<8;i++){await page.waitForTimeout(1000);samples.push(await page.evaluate(()=>({phase:groundPhase,...atlasStatus(),eye:__atlas.state().position.y})));}
    if(key)await page.keyboard.up(key);
   }
   const tuning=await page.evaluate(()=>groundAudit);
   assert(tuning.length>0);assert(tuning.every(t=>t.after<=t.before));assert(samples.every(s=>s.renderMode==='hdr'&&s.shadows));assert.deepEqual(errors,[]);
   evidence.walks[name]={samples,tuning,errors};console.log(name,JSON.stringify(tuning));await page.close();
  }
  await fs.writeFile('lane/evidence/ground-walk-2026-12-08/adaptive-app-'+label+'.json',JSON.stringify(evidence,null,2)+'\n');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
