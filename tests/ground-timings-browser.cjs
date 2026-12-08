// Matched paths without screenshot overhead; all browser work runs sequentially.
const {chromium}=require(process.env.ATLAS_PLAYWRIGHT_MODULE||'/opt/codex/cua_node/lib/node_modules/playwright-core');
const fs=require('node:fs/promises'),assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({executablePath:'/usr/bin/chromium',args:['--no-sandbox','--enable-unsafe-swiftshader']}),page=await browser.newPage({viewport:{width:384,height:768},deviceScaleFactor:1,reducedMotion:'reduce'}),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 const evidence={viewport:{width:384,height:768},dpr:1,note:'Chromium/SwiftShader rAF intervals, 12 warmup + 60 measured moving frames per scene, full bloom and shadows, fixed DPR for a matched cost comparison. Not Pixel timings.',runs:[]};
 try{
  // Reverse the order for Commons to avoid always measuring the fix last.
  for(const [space,labels] of [['square',['before','after']],['commons',['after','before']]])for(const label of labels){
   const base=label==='before'?(process.env.ATLAS_BEFORE_URL||'http://127.0.0.1:8015/'):(process.env.ATLAS_URL||'http://127.0.0.1:8014/');
   await page.goto(base+'tests/ground-walk-scene.html');await page.waitForFunction(()=>window.groundWalk);
   await page.evaluate(space=>{groundWalk.set(space,{dpr:1});for(let i=0;i<12;i++)groundWalk.step(i);},space);
   const samples=await page.evaluate(async()=>{const samples=[],raf=()=>new Promise(requestAnimationFrame);let last=await raf();for(let i=0;i<60;i++){const f=groundWalk.step(6+i%30),time=await raf();samples.push({...f,intervalMs:time-last});last=time;}return samples;});
   assert(samples.every(s=>s.quality.mode==='hdr'&&s.quality.shadows));
   const sorted=samples.map(s=>s.intervalMs).sort((a,b)=>a-b),summary={label,space,medianMs:sorted[30],p95Ms:sorted[57],calls:[...new Set(samples.map(s=>s.calls))],triangles:[...new Set(samples.map(s=>s.triangles))]};
   evidence.runs.push({...summary,samples});console.log(JSON.stringify(summary));
  }
  evidence.errors=errors;assert.deepEqual(errors,[]);await fs.writeFile('lane/evidence/ground-walk-2026-12-08/timings.json',JSON.stringify(evidence,null,2)+'\n');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
