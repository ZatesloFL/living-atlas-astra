// Controlled WebGL stage measurements, not a claim about physical phone fps.
const {chromium}=require(process.env.ATLAS_PLAYWRIGHT_MODULE||'/opt/codex/cua_node/lib/node_modules/playwright-core');
const fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict');
const label=process.env.ATLAS_STAGE_LABEL||'after',out=process.env.ATLAS_STAGE_OUTPUT||'lane/evidence/stage-2026-12-08';
const base=process.env.ATLAS_URL||'http://127.0.0.1:8012/';
(async()=>{
 await fs.mkdir(out,{recursive:true});
 const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--no-sandbox','--enable-unsafe-swiftshader']});
 const page=await browser.newPage({viewport:{width:960,height:640},deviceScaleFactor:1,reducedMotion:'reduce'}),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 try{
  await page.goto(base+'tests/stage-scene.html');await page.waitForFunction(()=>window.stageStudy);
  const results={label,at:new Date().toISOString(),viewport:{width:960,height:640},devicePixelRatio:1,renderer:'Chromium headless / SwiftShader; identical machine',measurement:'requestAnimationFrame intervals and CPU render submission + gl.finish wall time; 12 warmup frames, 3 rounds of 30 measured frames; fixed DPR, full bloom and shadows; no adaptive tuning during comparison. These are browser wall timings, not GPU timer queries or phone fps.',scenes:{}};
  for(const name of ['square','boycott','home']){
   const setup=await page.evaluate(name=>stageStudy.set(name),name);assert.equal(setup.quality.mode,'hdr');assert.equal(setup.quality.shadows,true);
   await page.evaluate(()=>{for(let i=0;i<12;i++)stageStudy.frame();});
   const samples=[];
   for(let round=0;round<3;round++)samples.push(...await page.evaluate(async()=>{const samples=[],raf=()=>new Promise(requestAnimationFrame);let last=await raf();for(let i=0;i<30;i++){const frame=stageStudy.frame(),time=await raf();samples.push({...frame,intervalMs:time-last});last=time;}return samples;}));
   const times=samples.map(s=>s.ms).sort((a,b)=>a-b),status=await page.evaluate(()=>stageStudy.status());
   const screenshot=name+'-'+label+'.png';await page.screenshot({path:path.join(out,screenshot)});
   const intervals=samples.map(s=>s.intervalMs).sort((a,b)=>a-b);
   results.scenes[name]={...setup,status,screenshot,frames:samples.length,frameMedianMs:intervals[45],frameP95Ms:intervals[85],submissionMedianMs:times[45],submissionP95Ms:times[85],drawCalls:[...new Set(samples.map(s=>s.calls))],triangles:[...new Set(samples.map(s=>s.triangles))]};
   console.log(name,JSON.stringify(results.scenes[name]));
  }
  assert.deepEqual(errors,[]);results.errors=errors;await fs.writeFile(path.join(out,label+'.json'),JSON.stringify(results,null,2)+'\n');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
