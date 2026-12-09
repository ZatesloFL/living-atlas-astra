const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {readFile,writeFile,mkdir} = require('node:fs/promises');
const {extname,resolve,sep} = require('node:path');
const {chromium} = require(process.env.ATLAS_PLAYWRIGHT_MODULE || 'playwright-core');
const {enterPlaceByAddress,atlasState} = require('./atlas-build-browser-controls.cjs');

const origin='https://zateslofl.github.io',prefix='/living-atlas-astra/';
const edge='https://ftnxmuenqfqkodizyekk.supabase.co';
const root=resolve(__dirname,'..'),served=process.env.ATLAS_SERVED==='1',live=process.env.ATLAS_LIVE_MODEL==='1';
const fileName='Atlas model study.glb',mime='model/gltf-binary';
const evidenceDir=process.env.ATLAS_MODEL_EVIDENCE;
const assetTypes={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml'};

async function installRoutes(context,bytes,proof,{name=fileName,useLive=live,useServed=served}={}) {
  const {measureModel}=await import('../src/model-intake.js');
  const sourceMeasurements=measureModel(bytes,mime);
  const items=new Map();
  const storedBytes=new Map();
  const holder='b'.repeat(64),session='a'.repeat(64);
  const receipt=id=>'10000000-0000-4000-8000-'+String(id).padStart(12,'0');
  const usage=()=>({allotmentBytes:1000000000,usedBytes:[...items.values()]
    .filter(item=>item.state!=='deleted').reduce((total,item)=>total+item.originalBytes,0),reservedBytes:0});
  const cors={'access-control-allow-origin':origin,'access-control-allow-methods':'POST, OPTIONS',
    'access-control-allow-headers':'authorization, content-type, x-atlas-upload'};
  const liveCalls=new WeakMap(),completed=[];
  if(useLive)context.on('requestfailed', request=>{
    const call=liveCalls.get(request);
    if(call)call.failure=request.failure()?.errorText;
  });
  if(useLive)context.on('response', response=>{
    const call=liveCalls.get(response.request());
    if(!call)return;
    call.status=response.status();
    if(!response.ok()){
      completed.push(response.json().then(({code})=>{if(typeof code==='string')call.code=code;}).catch(()=>{}));
      return;
    }
    if(call.gateway!=='atlas-sources'||!['upload','publish','delete'].includes(call.action))return;
    completed.push(response.json().then(data=>{
      call.record={id:data.item.id,state:data.item.state,sha256:data.item.sha256,
        snapshotReceiptId:data.item.snapshotReceiptId,declarationReceiptId:data.item.declarationReceiptId,
        modelMeasurements:data.item.modelMeasurements,usage:data.usage};
    }).catch(error=>proof.errors.push('Live '+call.action+' result: '+error.name)));
  });
  await context.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url());
    try {
      if(url.origin===origin&&url.pathname.startsWith(prefix)) {
        if(useServed)return await route.continue();
        const file=resolve(root,decodeURIComponent(url.pathname.slice(prefix.length))||'index.html');
        assert(file.startsWith(root+sep),url.pathname);
        return await route.fulfill({status:200,contentType:assetTypes[extname(file)],body:await readFile(file)});
      }
      const path=/^\/functions\/v1\/(ai-proxy|atlas-sources)\/(\w+)$/.exec(url.pathname);
      assert(url.origin===edge&&path,'Unexpected network destination '+url.origin+url.pathname);
      const [,gateway,action]=path;
      if(request.method()==='OPTIONS')return useLive?await route.continue():await route.fulfill({status:204,headers:cors});
      assert.equal(request.method(),'POST');
      assert(gateway!=='ai-proxy'||action==='session','A 3D model must never request AI assessment');
      const call={gateway,action};proof.calls.push(call);
      const uploadBody=action==='upload' ? request.postDataBuffer() : null;
      if(uploadBody){
        call.sentBytes=uploadBody.length;
        call.sentSha256=createHash('sha256').update(uploadBody).digest('hex');
      }
      if(useLive){
        liveCalls.set(request,call);
        return await route.continue();
      }
      const json=data=>route.fulfill({status:200,headers:cors,json:data});
      if(gateway==='ai-proxy')return await json({holder,session,expiresAt:new Date(Date.now()+180000).toISOString()});
      assert.equal(request.headers().authorization,'Bearer '+holder);
      if(action==='upload'){
        const spec=JSON.parse(decodeURIComponent(request.headers()['x-atlas-upload']));
        assert.equal(spec.filename,name);
        assert.equal(spec.originalBytes,uploadBody.length);
        assert.equal(spec.previewBytes,0);
        assert.equal(request.headers()['content-type'],mime);
        const item={...spec,sourceId:'upload-'+spec.id,contentType:mime,state:'uploaded',uploadedAt:'2026-12-08T12:00:00Z',
          sha256:call.sentSha256,snapshotReceiptId:receipt(11+items.size*2),modelMeasurements:measureModel(uploadBody,mime)};
        assert(item.modelMeasurements.triangleCount<=sourceMeasurements.triangleCount);
        items.set(item.id,item);
        storedBytes.set(item.id,uploadBody);
        return await json({item,usage:usage()});
      }
      if(action==='list')return await json({items:[...items.values()],usage:usage(),metrics:{...usage(),served:[]}});
      const body=request.postDataJSON();
      let item=items.get(body.id);
      assert(item,'Expected a source item known to the intercepted gateway');
      if(action==='media'){
        assert.equal(body.variant,'original');
        assert.equal(item.state,'published');
        return await route.fulfill({status:200,headers:cors,contentType:mime,body:storedBytes.get(item.id)});
      }
      if(action==='publish'){
        assert.equal(item.state,'uploaded');
        assert(!Object.hasOwn(body,'proposalReceiptId'));
        assert.deepEqual(body.scores.sensory,{amount:1,graphicness:0});
        const ordinal=[...items.keys()].indexOf(item.id);
        item={...item,state:'published',scores:body.scores,declarationReceiptId:receipt(12+ordinal*2)};
      }else if(action==='delete')item={...item,state:'deleted'};
      else assert.fail('Unexpected action '+action);
      items.set(item.id,item);
      return await json({item,usage:usage()});
    }catch(error){proof.errors.push(error.message.replace(/Bearer\s+[a-f\d]{64}/gi,'Bearer [redacted]'));await route.abort().catch(()=>{});}
  });
  return ()=>Promise.all(completed);
}

async function selectModelInCanvas(page, room, block) {
  const points=await page.evaluate(async ({room,block})=>{
    const T=await import('./vendor/three/three.module.min.js');
    const frame=__atlas.viewpoint.frame(room,block);
    if(!frame)return null;
    const target=frame.bounds.getCenter(new T.Vector3());
    const previous=__atlas.state().position;
    __atlas.position(previous.x,previous.z,Math.atan2(previous.x-target.x,previous.z-target.z));
    await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
    const state=__atlas.state();
    const camera=new T.PerspectiveCamera(state.viewpoint.fov,innerWidth/innerHeight,.08,112);
    camera.position.copy(state.position);
    camera.lookAt(camera.position.clone().add(new T.Vector3(...state.viewpoint.direction)));
    camera.updateMatrixWorld();
    return [0,.25,-.25].map(delta=>{
      const cursor=target.clone();cursor.y+=delta;cursor.project(camera);
      return [(cursor.x+1)*innerWidth/2,(1-cursor.y)*innerHeight/2];
    });
  },{room,block});
  assert(points?.length,'Model bounds are available for calling the ordinary Thing view');
  for(const [x,y] of points){
    if(!await page.evaluate(([x,y])=>document.elementFromPoint(x,y)?.id==='world',[x,y]))continue;
    await page.mouse.click(x,y);
    if(await page.locator('#thing-closer').isVisible())return;
  }
  assert.fail('No ordinary canvas click selected the hosted model: '+JSON.stringify(points));
}

if(require.main===module)(async()=>{
  const original=await readFile(resolve(__dirname,'fixtures/atlas-model-study.glb'));
  const {readModelDocument}=await import('../src/model-intake.js');
  const {modelStorage,packModel}=await import('../src/model-prep-storage.js');
  const {json,binary}=readModelDocument(original,mime);
  const scene=json.scenes[json.scene??0];
  json.nodes.push({name:'Offset placement point',translation:[0,2,0],children:scene.nodes});
  scene.nodes=[json.nodes.length-1];
  const bytes=Buffer.from(packModel(json,modelStorage(json,binary),false));
  const proof={served,live,assetBytes:bytes.length,calls:[],errors:[]};
  if(evidenceDir)await mkdir(evidenceDir,{recursive:true});
  const browser=await chromium.launch({executablePath:process.env.ATLAS_CHROMIUM||'/usr/bin/chromium',
    ...(process.env.ATLAS_TEST_PROXY?{proxy:{server:process.env.ATLAS_TEST_PROXY}}:{}),
    args:['--no-sandbox','--enable-unsafe-swiftshader',...(process.env.ATLAS_TEST_SPKI?['--ignore-certificate-errors-spki-list='+process.env.ATLAS_TEST_SPKI]:[])]});
  const context=await browser.newContext({viewport:{width:393,height:852},hasTouch:true,isMobile:true,serviceWorkers:'block',reducedMotion:'reduce'});
  const collectLiveCalls=await installRoutes(context,bytes,proof);
  const page=await context.newPage();
  let subject;
  page.setDefaultTimeout(23000);
  page.on('pageerror',error=>proof.errors.push(error.message));
  const shot=name=>evidenceDir?page.screenshot({path:resolve(evidenceDir,name+'.png')}):Promise.resolve();
  try {
    await page.goto(origin+prefix+'?safe&test');
    await page.locator('#setup-form [name=name]').fill('Synthetic model exhibit');
    await page.locator('#setup-form [name=age]').fill('30');
    await page.locator('#setup-form button[type=submit]').click();
    await page.locator('#arrival-interview-next').click();
    await page.locator('#arrival-preset').locator('xpath=ancestor::details').locator('summary').click();
    await page.locator('#arrival-preset').selectOption('Teen');
    await page.locator('#arrival-lens-next').click();
    await page.locator('[name=arrival-start][value=scratch]').check();
    await page.locator('#arrival-create').click();
    await page.waitForFunction(()=>atlasStatus().room.startsWith('home/')&&__atlas.state().viewpoint.ready);
    const room=await page.evaluate(()=>atlasStatus().room);
    await page.locator('#build-button').click();
    const dock=page.locator('#builder-hud');
    const tab=name=>dock.locator('[data-builder-action=panel][data-value="'+name+'"]');
    if(await tab('ask').getAttribute('aria-pressed')!=='true')await tab('ask').click();
    await dock.locator('#builder-question').fill('Place a lantern');
    await dock.locator('[data-builder-form=ask] button[type=submit]').click();
    await page.waitForFunction(()=>__atlas.build.draft.pieces.some(piece=>piece.kind==='lantern'));
    await tab('sources').click();
    await dock.getByRole('button',{name:'Connected sources',exact:true}).click();
    const sources=page.getByRole('dialog',{name:'Connected sources'}),composer=sources.locator('[data-source-chat]');
    const say=async words=>{await composer.locator('[name=message]').fill(words);await composer.locator('[type=submit]').click();};
    const file=page.waitForEvent('filechooser');
    await sources.getByRole('button',{name:'Attach file'}).click();
    await (await file).setFiles({name:fileName,mimeType:mime,buffer:bytes});
    await sources.locator('[data-source-chat-proposal=transfer]').waitFor();
    assert(!proof.calls.some(call=>call.action==='upload'));
    await say('yes');
    const proposed=sources.locator('[data-source-chat-proposal=declaration]');
    await proposed.waitFor();
    const preparation=proposed.locator('[data-model-preparation]');
    assert.match(await preparation.innerText(),/Before · Measured on this device.*After · Stored copy, measured by the Atlas/s);
    await preparation.getByText('What changed',{exact:true}).click();
    proof.preparation=await preparation.innerText();
    assert.match(proof.preparation,/Moved the placement point to the centre of the model’s floor/);
    assert.notEqual(proof.calls.find(call=>call.action==='upload').sentSha256,createHash('sha256').update(bytes).digest('hex'));
    const metrics=proposed.locator('[data-model-measurements]');
    assert.match(await metrics.innerText(),/24 triangles · 1 texture.*2 mesh nodes/s);
    await metrics.getByText('Texture sizes',{exact:true}).click();
    assert.match(await metrics.innerText(),/64 × 64 px · 191 B encoded/);
    proof.intake=await metrics.innerText();
    await shot('01-intake');
    await say('Set sensory amount to 1');
    await page.waitForFunction(()=>document.querySelector('[data-proposed-dial="sensory.amount"]')?.textContent==='1');
    assert(!proof.calls.some(call=>call.action==='publish'));
    await say('yes');
    await sources.getByText(/Declaration confirmed.*published/).waitFor();
    await say('Place model on the left');
    const piece=await page.waitForFunction(()=>__atlas.build.draft.pieces.find(piece=>piece.kind==='hosted-model')).then(handle=>handle.jsonValue());
    const id=piece.ref.thingId;
    subject={room,id};
    await sources.getByRole('button',{name:'Close connected sources'}).click();
    await dock.locator('[data-builder-action=select][data-value="'+piece.id+'"]').click();
    const editor=dock.locator('[data-builder-form=piece]');
    const adjustedX=piece.transform.position[0]+.1;
    await editor.locator('[name="position.0"]').fill(String(adjustedX));
    await editor.locator('[name=yaw]').fill('40');
    await editor.locator('[name=scale]').fill('1.5');
    assert.equal(await editor.locator('[name^="material."]').count(),1);
    await editor.locator('[name="material.0"]').fill('#df8151');
    await editor.getByRole('button',{name:'Apply draft edits'}).click();
    const change=await page.waitForFunction(pieceId=>{
      const active=__atlas.build.draft.pieces.find(piece=>piece.id===pieceId);
      return active?.transform.scale===1.5&&active.settings.materialColors?.['0']==='#df8151'?active:null;
    },piece.id).then(handle=>handle.jsonValue());
    assert.equal(change.transform.position[0],adjustedX);
    assert(change.transform.yaw>0);
    proof.draft=change.transform;
    proof.color=change.settings.materialColors;
    const catalogHas=()=>page.evaluate(async ({room,blockId})=>(await import('./src/data.js')).ROOMS[room].blocks.some(b=>b.id===blockId),{room,blockId:piece.block.id});
    assert.equal(await catalogHas(),false);
    await shot('02-draft');
    await dock.locator('[data-builder-action=review]').click();
    await dock.getByRole('heading',{name:'Review publication'}).waitFor();
    await dock.locator('[data-builder-action=publish]').click();
    await dock.locator('.builder-status').filter({hasText:/Published/}).waitFor();
    proof.publication=await dock.locator('.builder-status').innerText();
    assert.equal(await catalogHas(),true);
    await dock.getByRole('button',{name:'Back to visiting'}).click();
    await enterPlaceByAddress(page,room+'/drive');
    await enterPlaceByAddress(page,room);
    await page.waitForFunction(({room,id})=>!!__atlas.viewpoint.frame(room,id)&&__atlas.scene().children.some(node=>
      node.name==='Hosted model'&&node.userData.sourceStatus==='ready'),{room,id});
    await selectModelInCanvas(page,room,id);
    assert.equal(await page.locator('#sheet-title').innerText(),'Atlas Model Study');
    await page.locator('#sheet-content [data-model-measurements]').getByText('Texture sizes',{exact:true}).click();
    proof.card=await page.locator('#sheet-content').innerText();
    assert.match(proof.card,/24 triangles.*2 mesh nodes/s);
    assert.match(proof.card,/uploaded copy, as of/i);
    await shot('03-published-card');
    await page.locator('#thing-closer').click();
    await page.locator('#viewpoint-confirm').click();
    await page.waitForFunction(room=>atlasStatus().room===room&&document.querySelector('#sheet').hidden&&__atlas.state().viewpoint.ready,room);
    proof.view=await page.evaluate(({room,id})=>{
      const frame=__atlas.viewpoint.frame(room,id),marker='exhibit:'+room+':'+id,materials=[];
      __atlas.scene().traverse(mesh=>{
        if(mesh.isMesh&&mesh.userData.id===marker&&mesh.material?.color)materials.push({name:mesh.material.name,color:mesh.material.color.getHexString(),textured:!!mesh.material.map});
      });
      const state=__atlas.state();
      return {room:state.room,position:state.position.toArray(),direction:state.viewpoint.direction,bounds:frame.bounds.min.toArray().concat(frame.bounds.max.toArray()),materials};
    },{room,id});
    assert(proof.view.materials.some(material=>material.color==='df8151')&&proof.view.materials.some(material=>material.textured));
    await shot('04-viewing-spot');
    proof.snapshot=await page.evaluate(async ({room,id})=>{
      const [{ROOMS},{sourcedRoom}]=await Promise.all([import('./src/data.js'),import('./src/source-catalog.js')]);
      return sourcedRoom(ROOMS[room],__atlas.state().lens).blocks.find(block=>block.id===id).source;
    },{room,id});
    const chain=(await atlasState(page)).receipts;
    proof.receipts=['declare-upload','place-source'].map(action=>{
      const proposed=chain.findLast(row=>row.action==='atlas_proposed'&&row.diff.value?.action===action);
      const confirmed=chain.find(row=>row.action==='atlas_confirmed'&&row.diff.proposalReceipt===proposed?.hash);
      const applied=chain.find(row=>row.action==='atlas_applied'&&row.diff.confirmationReceipt===confirmed?.hash);
      assert(proposed&&confirmed&&applied,action+' receipts');
      return {action,proposed:proposed.hash,confirmed:confirmed.hash,applied:applied.hash,domainReceipt:applied.diff.result?.appliedReceipt};
    });
    if(process.env.ATLAS_REMOVE_MODEL==='1'){
      await page.locator('#build-button').click();
      if(await tab('sources').getAttribute('aria-pressed')!=='true')await tab('sources').click();
      await dock.getByRole('button',{name:'Connected sources',exact:true}).click();
      await sources.getByRole('button',{name:'Source inspector',exact:true}).click();
      const row=sources.locator('[data-upload-id="'+proof.snapshot.itemId+'"]');
      await row.getByText('Delete hosted copy',{exact:true}).click();
      await row.getByRole('button',{name:'Delete file and preview',exact:true}).click();
      await row.getByText('Hosted copy deleted',{exact:true}).waitFor();
      assert.equal(await catalogHas(),true,'Deletion retains the placed Thing reference.');
      proof.removed=true;
    }
    proof.build=await page.evaluate(()=>atlasDiagnostics().build);
    if(process.env.ATLAS_EXPECT_STAMP)assert.equal(proof.build,process.env.ATLAS_EXPECT_STAMP);
    await collectLiveCalls();
    if(live){
      const transfer=proof.calls.find(call=>call.action==='upload');
      const uploaded=transfer?.record;
      const declared=proof.calls.find(call=>call.action==='publish')?.record;
      assert.equal(uploaded?.usage.usedBytes,transfer.sentBytes);
      assert.equal(uploaded.sha256,transfer.sentSha256);
      assert.equal(declared?.declarationReceiptId,proof.receipts[0].domainReceipt);
      if(proof.removed)assert.equal(proof.calls.find(call=>call.action==='delete')?.record?.usage.usedBytes,0);
    }
    assert.deepEqual(proof.errors,[]);
    proof.result='pass';
  }catch(error){
    proof.result='fail';proof.failure=error.message;
    proof.location=await page.evaluate(async subject=>{
      const state=window.__atlas?.state(),scene=window.__atlas?.scene();
      const details={status:window.atlasStatus?.(),sheet:document.querySelector('#sheet-content')?.innerText,
        builder:document.querySelector('#builder-panel')?.innerText};
      if(!subject||!state)return details;
      const [{ROOMS},{sourcedRoom},{selectContent,blockAccess}]=await Promise.all([import('./src/data.js'),import('./src/source-catalog.js'),import('./src/content.js')]);
      const {room,id}=subject, view=sourcedRoom(ROOMS[room],state.lens);
      const block=view.blocks.find(block=>block.id===id);
      return {...details,limits:state.lens.limits,fixtures:view.builderFixtures,block,gate:block&&blockAccess(block,view,state.lens),
        selected:selectContent(view,state.lens).blocks.map(block=>block.id),models:scene?.children.filter(node=>node.name==='Hosted model').map(node=>node.userData)};
    },subject).catch(()=>null);
    await shot('failure').catch(()=>{});throw error;
  }finally{
    await collectLiveCalls();
    if(evidenceDir)await writeFile(resolve(evidenceDir,'evidence.json'),JSON.stringify(proof,null,2)+'\n');
    console.log(JSON.stringify(proof));
    await browser.close();
  }
})().catch(error=>{console.error(error);process.exitCode=1;});

module.exports={installRoutes};
