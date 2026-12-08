const {chromium}=require(process.env.ATLAS_PLAYWRIGHT_MODULE||'/opt/codex/cua_node/lib/node_modules/playwright-core');
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),arrival=require('./arrival-setup.cjs');
const base=process.env.ATLAS_URL||'http://127.0.0.1:8012/',out=process.env.ATLAS_STAGE_OUTPUT||'lane/evidence/stage-2026-12-08';
(async()=>{
 const browser=await chromium.launch({executablePath:'/usr/bin/chromium',args:['--no-sandbox','--enable-unsafe-swiftshader']}),page=await browser.newPage({viewport:{width:960,height:640},reducedMotion:'reduce'}),errors=[],evidence={};
 page.on('pageerror',e=>errors.push(e.message));
 const ask=async words=>{await page.locator('#atlas-ask').fill(words);await page.locator('#atlas-ask').press('Enter');await page.waitForFunction(words=>{const ui=window.__atlasPage?.atlasUI??window.__atlas?.atlas;return !ui?.busy&&ui?.messages.findLast(m=>m.who==='you')?.text===words;},words);};
 try{
  await fs.mkdir(out,{recursive:true});await page.goto(base+'?test&safe&ai=local');await page.locator('[name=age]').fill('34');await arrival(page,{square:false,preset:'Teen',start:'reading'});
  await page.waitForFunction(()=>__atlas.scene().userData.stage?.preset==='Hearth');
  const initial=await page.evaluate(async()=>{const {ROOMS}=await import('./src/data.js'),key=__atlas.state().context.room;return {key,contents:JSON.stringify(ROOMS[key]),stage:__atlas.scene().userData.stage};});
  await page.locator('#ask-atlas-status').click();await ask('make it evening');
  await page.waitForFunction(()=>__atlas.scene().userData.stage.preset==='Evening');assert.equal(await page.locator('#atlas-confirm').count(),0);
  evidence.words=await page.locator('.atlas-conversation').innerText();assert.match(evidence.words,/Lighting set to Evening/);
  evidence.privateChange=await page.evaluate(async initial=>{const {ROOMS}=await import('./src/data.js'),a=__atlas.access,rows=a.data.ledgers[ROOMS[initial.key].id];return {place:initial.key,presentation:a.data.policies[ROOMS[initial.key].id].presentation,receipt:rows.findLast(r=>r.action==='place_lighting_changed'),contentsUnchanged:initial.contents===JSON.stringify(ROOMS[initial.key]),stage:__atlas.scene().userData.stage};},initial);
  assert(evidence.privateChange.contentsUnchanged);assert(evidence.privateChange.receipt.diff.confirmationReceipt);await page.screenshot({path:out+'/spoken-evening.png'});
  await page.reload();await page.waitForFunction(()=>window.__atlas?.scene().userData.stage?.preset==='Evening');evidence.reloaded=true;
  console.log('PASS private request and reload');
  // An edit to a shared Place stops at its existing proposal/yes boundary.
  await page.evaluate(async key=>{await __atlas.access.policy(key,'public',__atlas.state().lens);},initial.key);
  await page.locator('#ask-atlas-status').click();await ask('make it gallery');await page.locator('#atlas-confirm').waitFor();assert.equal(await page.evaluate(()=>__atlas.scene().userData.stage.preset),'Evening');
  evidence.sharedProposal=await page.locator('.atlas-proposal').innerText();await page.locator('#atlas-confirm').click();await page.waitForFunction(()=>__atlas.scene().userData.stage.preset==='Gallery');
  await page.evaluate(async key=>{await __atlas.access.policy(key,'hidden',__atlas.state().lens);},initial.key);
  await page.locator('#sheet-close').click();
  console.log('PASS shared proposal and confirmation');
  // Publish a real kit bench through Builder's public API, then withhold it via the Lens.
  const target=await page.evaluate(async()=>{const {scores,pair}=await import('./src/scores.js'),room=__atlas.state().context.room,lens=__atlas.state().lens,b=__atlas.build.builder;await b.add(room,lens,'bench',{position:[0,0,2],settings:{title:'Synthetic stage Lens check'}});await b.edit(room,lens,d=>{d.pieces.at(-1).block.content=scores({violence:pair(1,1)});});await b.preview(room,lens,lens);await b.publish(room,lens);return {room,thing:b.open(room,lens).pieces.at(-1).block.id};});
  const markers=()=>page.evaluate(target=>{let count=0;const marker='exhibit:'+target.room+':'+target.thing;__atlas.scene().traverse(o=>{count+=(o.userData.ids??[]).filter(id=>id===marker).length;count+=o.userData.id===marker?1:0;});return count;},target);
  assert(await markers()>0);await page.locator('#ask-atlas-status').click();await ask('Set violence to 0 x 0');await page.waitForFunction(()=>__atlas.state().lens.limits.violence.amount===0);assert.equal(await markers(),0);
  evidence.lensGuard={subject:target,withheldBefore:true,presets:[]};
  for(const name of ['daylight','evening','gallery','hearth']){await ask('make it '+name);assert.equal(await markers(),0);evidence.lensGuard.presets.push({preset:name,renderedInstances:await markers()});}
  await page.locator('#sheet-close').click();await page.keyboard.press('e');await page.mouse.move(470,400);await page.mouse.wheel(0,-1200);await page.waitForFunction(()=>__atlas.state().viewpoint.fov<__atlas.state().viewpoint.normalFov);
  assert.equal(await markers(),0);evidence.lensGuard.aboveAndZoomed={position:await page.evaluate(()=>__atlas.state().position),view:await page.evaluate(()=>__atlas.state().viewpoint),renderedInstances:await markers()};
  assert(evidence.lensGuard.aboveAndZoomed.view.flying);console.log('PASS withheld Thing across all moods, rise and zoom');
  // Page form consumes the same Place record; returning to 3D keeps the preset.
  await page.goto(base+'?page&test&ai=local&room='+encodeURIComponent(initial.key));await page.waitForFunction(()=>window.__atlasPage?.room?.startsWith('home/'));await page.locator('#page-ask-atlas').click();await ask('make it daylight');
  evidence.pageWords=await page.locator('.atlas-conversation').innerText();assert.match(evidence.pageWords,/Lighting set to Daylight/);
  await ask('Only help with Lens');await ask('make it evening');evidence.narrowed=await page.locator('#atlas-message').innerText();assert.match(evidence.narrowed,/active suggest grant for build/);
  await page.goto(base+'?test&safe&ai=local');await page.waitForFunction(()=>window.__atlas?.scene().userData.stage?.preset==='Daylight');evidence.pageTo3d=true;
  assert.deepEqual(await page.evaluate(()=>atlasDiagnostics().errors),[]);
  // Instrument declared motion, reduced motion and unchanged instance/particle buffers.
  await page.goto(base+'tests/stage-scene.html');await page.waitForFunction(()=>window.stageStudy);
  evidence.motion=await page.evaluate(async()=>{await stageStudy.set('square');const w=stageStudy.world(),particleVersion=w.dust.geometry.attributes.position.version;let trees=0;w.scene.traverse(o=>{const sway=o.geometry?.attributes.stageSway;if(sway)for(let i=0;i<sway.count;i++)if(sway.getX(i)>0)trees++;});
   const reduced=w.stageUniforms.motion.value;stageStudy.motion(1);const on=w.stageUniforms.motion.value;stageStudy.motion(9);const afterVersion=w.dust.geometry.attributes.position.version;
   w.lens.hard.sensory={amount:0,graphicness:0};w.update(10);const hardOff=w.stageUniforms.motion.value;
   await stageStudy.set('boycott');stageStudy.motion(12);return {trees,reduced,on,particleBufferVersionBefore:particleVersion,particleBufferVersionAfter:afterVersion,hardOff,galleryOff:stageStudy.world().stageUniforms.motion.value};});
  assert(evidence.motion.trees>0);assert.equal(evidence.motion.reduced,0);assert.equal(evidence.motion.on,1);assert.equal(evidence.motion.particleBufferVersionBefore,evidence.motion.particleBufferVersionAfter);assert.equal(evidence.motion.hardOff,0);assert.equal(evidence.motion.galleryOff,0);
  evidence.adaptive=await page.evaluate(()=>{const r=stageStudy.renderer,before=r.ratio;r.adjust(20);stageStudy.frame();return {before,after:r.ratio,mode:r.status().mode};});assert(evidence.adaptive.after<evidence.adaptive.before);
  evidence.fallback=[];
  for(const [faults,mode] of [['render:hdr','ldr'],['render:hdr,render:ldr','direct'],['render:hdr,render:ldr,render:direct','unshadowed']]){
   await page.goto(base+'?test&ai=local&fail='+encodeURIComponent(faults));await page.waitForFunction(()=>window.__atlas||window.__atlasPage);
   const status=await page.evaluate(()=>atlasStatus());assert.equal(status.mode,'3d');assert.equal(status.renderMode,mode);evidence.fallback.push({faults,mode:status.renderMode});
  }
  evidence.errors=errors;assert.deepEqual(errors,[]);await fs.writeFile(out+'/controls.json',JSON.stringify(evidence,null,2)+'\n');console.log('PASS spoken moods in 3D and Page, linked receipts, shared confirmation, narrowed grant, reload, Lens guard and declared motion');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
