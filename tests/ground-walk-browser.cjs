const {chromium}=require(process.env.ATLAS_PLAYWRIGHT_MODULE||'/opt/codex/cua_node/lib/node_modules/playwright-core');
const fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict'),{execFileSync}=require('node:child_process');
const base=process.env.ATLAS_URL||'http://127.0.0.1:8014/',label=process.env.ATLAS_WALK_LABEL||'after',diagnostic=process.env.ATLAS_WALK_DIAGNOSTIC||'normal';
const output='lane/evidence/ground-walk-2026-12-08',frameRoot='/tmp/atlas-ground-frames/'+label+'-'+diagnostic;
const spaces=(process.env.ATLAS_WALK_SPACES||'square,commons').split(',');
const modes=(process.env.ATLAS_WALK_MODES||'fixed,adaptive').split(',');
(async()=>{
 const browser=await chromium.launch({executablePath:'/usr/bin/chromium',args:['--no-sandbox','--enable-unsafe-swiftshader']}),page=await browser.newPage({viewport:{width:384,height:768},deviceScaleFactor:1.65,reducedMotion:'reduce'}),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 page.on('console',m=>{if(m.type()==='error'&&/THREE|shader|WebGL/i.test(m.text()))errors.push(m.text());});
 try{
  await fs.mkdir(output,{recursive:true});await page.goto(base+'tests/ground-walk-scene.html');await page.waitForFunction(()=>window.groundWalk);
  const evidence={label,diagnostic,viewport:{width:384,height:768},note:'Controlled real-World walk at 1.88 m. Ambient motion frozen to isolate the ground. Adaptive-on clips replay low-fps tuning inputs through the actual Renderer.adjust; adaptive-before.json separately records the running app with its normal adaptive loop. Screenshots and software rendering are not phone frame-time measurements.',walks:{}};
  for(const space of spaces)for(const mode of modes){
   const adaptive=mode==='adaptive';
   const name=space+'-'+(adaptive?'adaptive':'fixed'),dir=path.join(frameRoot,name);await fs.mkdir(dir,{recursive:true});
   const setup=await page.evaluate(({space,diagnostic,adaptive})=>groundWalk.set(space,{dpr:adaptive?1.65:1,diagnostic}),{space,diagnostic,adaptive});
   const frames=[];
   for(let index=0;index<46;index++){
    // Same recorded slow-device controller input before/after; no DPR override.
    const frame=await page.evaluate(({index,adaptive})=>groundWalk.step(index,{fps:adaptive&&[8,20,32].includes(index)?30:null}),{index,adaptive});frames.push(frame);
    await page.screenshot({path:path.join(dir,String(index).padStart(3,'0')+'.png'),scale:'css'});
   }
   assert.equal(frames.at(-1).quality.mode,'hdr');assert(frames.every(f=>f.quality.shadows));
   const movie=label+'-'+diagnostic+'-'+name+'.mp4';
   execFileSync('ffmpeg',['-loglevel','error','-y','-framerate','12','-i',dir+'/%03d.png','-c:v','libx264','-preset','fast','-crf','18','-pix_fmt','yuv420p',path.join(output,movie)]);
   const before=path.join(dir,'005.png'),end=path.join(dir,'040.png');await fs.copyFile(before,path.join(output,label+'-'+diagnostic+'-'+name+'-start.png'));await fs.copyFile(end,path.join(output,label+'-'+diagnostic+'-'+name+'-end.png'));
   evidence.walks[name]={setup,movie,frames};console.log(name,JSON.stringify({dpr:[...new Set(frames.map(f=>f.dpr))],calls:[...new Set(frames.map(f=>f.calls))]}));
  }
  evidence.errors=errors;assert.deepEqual(errors,[]);await fs.writeFile(path.join(output,label+'-'+diagnostic+'.json'),JSON.stringify(evidence,null,2)+'\n');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
