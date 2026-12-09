const assert=require('node:assert/strict');
const {mkdir,writeFile}=require('node:fs/promises');
const {resolve}=require('node:path');
const {chromium}=require(process.env.ATLAS_PLAYWRIGHT_MODULE||'playwright-core');
const {roomModelBytes,dimensions,doorway}=require('./fixtures/room-model.cjs');
const {installRoutes}=require('./hosted-model-browser.cjs');
const {enterPlaceByAddress}=require('./atlas-build-browser-controls.cjs');

const url='https://zateslofl.github.io/living-atlas-astra/?safe&test';
const fileName='Synthetic room-sized model.glb',mimeType='model/gltf-binary';
const evidenceDir=process.env.ATLAS_MODEL_EVIDENCE;
const viewport={width:393,height:852};
const useServed=process.env.ATLAS_PLACEMENT_SERVED==='1';
const proof={mode:useServed?'served Pages, intercepted gateway, synthetic GLB':'local Chromium, intercepted gateway, synthetic GLB',
  viewport,fixture:{dimensions,doorway},calls:[],errors:[]};
const near=(actual,expected,tolerance=.03)=>assert(Math.abs(actual-expected)<tolerance,`${actual} is not within ${tolerance} of ${expected}`);

async function startHome(page) {
  await page.goto(url);
  await page.locator('#setup-form [name=name]').fill('Synthetic room model owner');
  await page.locator('#setup-form [name=age]').fill('34');
  await page.locator('#setup-form button[type=submit]').click();
  await page.locator('#arrival-interview-next').click();
  await page.locator('#arrival-preset').locator('xpath=ancestor::details').locator('summary').click();
  await page.locator('#arrival-preset').selectOption('Teen');
  await page.locator('#arrival-lens-next').click();
  await page.locator('[name=arrival-start][value=scratch]').check();
  await page.locator('#arrival-create').click();
  await page.waitForFunction(()=>atlasStatus().room.startsWith('home/')&&__atlas.state().viewpoint.ready);
  return page.evaluate(()=>atlasStatus().room);
}

async function openSources(page,room) {
  await page.locator('#build-button').click();
  await page.waitForFunction(room=>__atlas.build.draft?.roomKey===room,room);
  const dock=page.locator('#builder-hud');
  const sourcesTab=dock.locator('[data-builder-action=panel][data-value=sources]');
  if(await sourcesTab.getAttribute('aria-pressed')!=='true')await sourcesTab.click();
  await dock.getByRole('button',{name:'Connected sources',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Connected sources'});
  const form=dialog.locator('[data-source-chat]');
  const say=async text=>{await form.locator('[name=message]').fill(text);await form.locator('[type=submit]').click();};
  return {dock,dialog,say};
}

async function uploadRoom(page,{dialog,say},bytes) {
  const chooser=page.waitForEvent('filechooser');
  await dialog.getByRole('button',{name:'Attach file'}).click();
  await (await chooser).setFiles({name:fileName,mimeType,buffer:bytes});
  await dialog.locator('[data-source-chat-proposal=transfer]').waitFor();
  await say('yes');
  const proposed=dialog.locator('[data-source-chat-proposal=declaration]');
  assert.match(await proposed.locator('[data-model-measurements]').innerText(),/96 triangles.*1 mesh node/s);
  await say('Set sensory amount to 1');
  await page.waitForFunction(()=>document.querySelector('[data-proposed-dial="sensory.amount"]')?.textContent==='1');
  await say('yes');
  await dialog.getByText(/Declaration confirmed.*published/).waitFor();
}

async function placedPiece(page,condition) {
  const result=await page.waitForFunction(condition=>{
    const model=__atlas.build.draft?.pieces.find(piece=>piece.kind==='hosted-model');
    if(!model)return null;
    if(condition==='scaled'&&!(model.transform.scale<.95))return null;
    if(condition==='rotated'&&Math.abs(model.transform.yaw)<.08)return null;
    return model;
  },condition);
  return result.jsonValue();
}

async function readSceneModel(page,stage) {
  await page.waitForFunction(stage=>{
    const scene=stage?__atlas.buildScene():__atlas.scene();
    const models=scene?.children.filter(node=>node.name==='Hosted model');
    return models?.length&&models.every(model=>model.userData.sourceStatus==='ready');
  },stage);
  return page.evaluate(async stage=>{
    const {Box3}=await import('./vendor/three/three.module.min.js');
    const scene=stage?__atlas.buildScene():__atlas.scene();
    return scene.children.filter(node=>node.name==='Hosted model').map(node=>{
      const bounds=new Box3().setFromObject(node);
      return {position:node.position.toArray(),rotation:node.rotation.y,scale:node.scale.toArray(),
        bounds:{min:bounds.min.toArray(),max:bounds.max.toArray()},pieceId:node.userData.builderPieceId,
        hasPlaceholder:!!node.getObjectByName('Hosted model placeholder')};
    });
  },stage);
}

async function dragTouch(session,{x,y},dx,dy) {
  const dispatch=(type,touchPoints)=>session.send('Input.dispatchTouchEvent',{type,touchPoints});
  await dispatch('touchStart',[{x,y,id:1}]);
  for(let i=1;i<=8;i++)await dispatch('touchMove',[{x:x+dx*i/8,y:y+dy*i/8,id:1}]);
  await dispatch('touchEnd',[]);
}

async function dragHandle(page,session,name,dx,dy) {
  const handle=page.locator('[data-model-handle='+name+']');
  await handle.waitFor();
  const {x,y,width,height}=await handle.boundingBox();
  await dragTouch(session,{x:x+width/2,y:y+height/2},dx,dy);
}

// The Top-down camera is almost vertical. Invert three ground samples, then
// compensate for the roof's perspective to hit actual geometry with touch.
async function modelRoofPoint(page,room,model) {
  return page.evaluate(async ({room,model})=>{
    const {ROOMS}=await import('./src/data.js');
    const pick=point=>__atlas.build.api.pickBuildPosition(point);
    const center={x:innerWidth/2,y:innerHeight/2};
    const a=pick(center),b=pick({x:center.x+50,y:center.y}),c=pick({x:center.x,y:center.y+50});
    const xx=(b.x-a.x)/50,xz=(b.z-a.z)/50,yx=(c.x-a.x)/50,yz=(c.z-a.z)/50;
    const height=Math.hypot(xx,xz)*(ROOMS[room].layout.scale??1)*innerHeight/(2*Math.tan(55*Math.PI/360));
    const scale=height/(height-model.bounds.max[1]);
    const determinant=xx*yz-xz*yx;
    const viewport=(x,z)=>({x:center.x+(x*yz-z*yx)*scale/determinant,y:center.y+(z*xx-x*xz)*scale/determinant});
    const pointer=viewport(model.piece.transform.position[0]-a.x,model.piece.transform.position[2]-a.z);
    const offsets=[[0,0],[18,0],[-18,0],[0,-24],[0,24],[18,-24],[-18,-24]];
    return offsets.map(([x,y])=>({x:pointer.x+x,y:pointer.y+y})).find(({x,y})=>
      document.elementFromPoint(x,y)?.id==='world'&&document.elementFromPoint(x+30,y+15)?.id==='world');
  },{room,model});
}

async function catalog(page,room,piece) {
  return page.evaluate(async ({room,sourceId,blockId})=>{
    const {ROOMS}=await import('./src/data.js');
    const place=ROOMS[room];
    return {pieces:place.kitPieces.filter(piece=>piece.kind==='hosted-model'&&piece.ref.thingId===sourceId),
      blocks:place.blocks.filter(block=>block.id===blockId)};
  },{room,sourceId:piece.ref.thingId,blockId:piece.block.id});
}

const atlasReceiptCount=page=>page.evaluate(()=>__atlas.atlas.records.state(__atlas.state().lens).receipts.length);

async function apertureAndWalk(page,room,captureApproach) {
  const door=await page.evaluate(async ({dimensions,doorway})=>{
    const {Vector3,Raycaster}=await import('./vendor/three/three.module.min.js');
    const model=__atlas.scene().children.find(node=>node.name==='Hosted model');
    const face=dimensions.depth/2;
    function openingAt(x,y) {
      const origin=model.localToWorld(new Vector3(x,y,face+.4));
      const point=model.localToWorld(new Vector3(x,y,face));
      const ray=new Raycaster(origin,point.sub(origin).normalize(),0,model.scale.x*.7);
      return !ray.intersectObject(model,true).length;
    }
    const center=openingAt(0,1.85);
    const sides=[openingAt(-doorway.width/2+.05,1.85),openingAt(doorway.width/2-.05,1.85),
      openingAt(-doorway.width/2-.05,1.85),openingAt(doorway.width/2+.05,1.85)];
    const lintel=doorway.sill+doorway.height;
    const top=[openingAt(0,lintel-.05),openingAt(0,lintel+.05)];
    const approach=model.localToWorld(new Vector3(0,0,face+3.4));
    const front=model.localToWorld(new Vector3(0,0,face+1));
    const inside=model.localToWorld(new Vector3(0,0,face-3.4));
    const count=Object.values(__atlas.access.data.ledgers).flat().filter(record=>record.action==='access_used').length;
    return {center,sides,top,approach:[approach.x,approach.z],start:[front.x,front.z],inside:[inside.x,inside.z],yaw:model.rotation.y,count};
  },{dimensions,doorway});
  assert.equal(door.center,true);
  assert.deepEqual(door.sides,[true,true,false,false]);
  assert.deepEqual(door.top,[true,false]);
  await page.evaluate(({approach,yaw})=>__atlas.position(...approach,yaw),door);
  await captureApproach();
  await page.evaluate(({start,yaw})=>__atlas.position(...start,yaw),door);
  await page.locator('#world').focus();
  await page.keyboard.down('w');
  try {
    await page.waitForFunction(([x,z])=>Math.hypot(atlasStatus().position.x-x,atlasStatus().position.z-z)<.4,door.inside);
  }finally{await page.keyboard.up('w');}
  const arrived=await page.evaluate(()=>({room:atlasStatus().room,position:atlasStatus().position,
    count:Object.values(__atlas.access.data.ledgers).flat().filter(record=>record.action==='access_used').length}));
  assert.equal(arrived.room,room);
  assert.equal(arrived.count,door.count);
  return {...door,arrived,scope:'Walk through the mesh opening within the same Atlas Place'};
}

async function main() {
  const bytes=roomModelBytes();
  if(evidenceDir)await mkdir(evidenceDir,{recursive:true});
  const browser=await chromium.launch({executablePath:process.env.ATLAS_CHROMIUM||'/usr/bin/chromium',
    ...(process.env.ATLAS_TEST_PROXY?{proxy:{server:process.env.ATLAS_TEST_PROXY}}:{}),
    args:['--no-sandbox','--enable-unsafe-swiftshader',...(process.env.ATLAS_TEST_SPKI?['--ignore-certificate-errors-spki-list='+process.env.ATLAS_TEST_SPKI]:[])]});
  const context=await browser.newContext({viewport,hasTouch:true,isMobile:true,reducedMotion:'reduce',serviceWorkers:'block'});
  await installRoutes(context,bytes,proof,{name:fileName,useLive:false,useServed});
  const page=await context.newPage();
  page.setDefaultTimeout(30000);
  page.on('pageerror',error=>proof.errors.push(error.message));
  const shot=async name=>{
    if(!evidenceDir)return;
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    await page.screenshot({path:resolve(evidenceDir,name+'.png')});
  };
  try {
    const home=await startHome(page),drive=home+'/drive';
    const source=await openSources(page,home);
    await uploadRoom(page,source,bytes);
    await source.say('Place model');
    await source.dialog.getByText(/on the nearest open ground in your draft/i).first().waitFor();
    const initial=await placedPiece(page);
    const beforeDuplicate=await atlasReceiptCount(page);
    await source.say('Place model');
    const duplicate=source.dialog.getByText(/already has a place in this draft/i).last();
    await duplicate.waitFor();
    proof.duplicate=await duplicate.innerText();
    assert.equal(await page.evaluate(()=>__atlas.build.draft.pieces.filter(piece=>piece.kind==='hosted-model').length),1);
    assert.equal(await atlasReceiptCount(page),beforeDuplicate);
    await source.dialog.getByRole('button',{name:'Close connected sources'}).click();
    const first=await readSceneModel(page,true);
    assert.equal(first.length,1);
    assert.equal(first[0].pieceId,initial.id);
    assert.equal(first[0].hasPlaceholder,false);
    assert.equal(first[0].scale[0],1);
    near(first[0].bounds.min[1],0);
    near(first[0].bounds.max[0]-first[0].bounds.min[0],dimensions.width);
    near(first[0].bounds.max[1]-first[0].bounds.min[1],dimensions.height);
    near(first[0].bounds.max[2]-first[0].bounds.min[2],dimensions.depth);
    assert.deepEqual(await catalog(page,home,initial),{pieces:[],blocks:[]});
    proof.openGround=first[0];
    if(await source.dock.getByRole('button',{name:'Hide panel'}).isVisible())await source.dock.getByRole('button',{name:'Hide panel'}).click();
    await shot('01-placed-on-open-ground');
    console.log('PASS one unscaled room model fits open ground and remains in draft');

    const session=await context.newCDPSession(page);
    await page.evaluate(()=>{
      window.roomModelMoves=[];
      document.addEventListener('pointermove',event=>{
        if(event.isTrusted&&event.pointerType==='touch')window.roomModelMoves.push(event.target.id||event.target.dataset.modelHandle||event.target.tagName);
      },true);
    });
    await dragHandle(page,session,'scale',0,40);
    const scaled=await placedPiece(page,'scaled');
    near(scaled.transform.scale,Math.exp(-.25));
    await readSceneModel(page,true);
    await dragHandle(page,session,'rotate',40,0);
    const rotated=await placedPiece(page,'rotated');
    near(rotated.transform.yaw-initial.transform.yaw,Math.PI/6);
    const {dock}=source;
    await dock.locator('[data-builder-action=camera][data-value=top-down]').click();
    if(await dock.getByRole('button',{name:'Hide panel'}).isVisible())await dock.getByRole('button',{name:'Hide panel'}).click();
    const [anchor]=await readSceneModel(page,true);
    const point=await modelRoofPoint(page,home,{...anchor,piece:rotated});
    assert(point,'The selected roof is visible and reachable in the Top-down sketch');
    await dragTouch(session,point,30,15);
    await page.waitForFunction(({id,position})=>{
      const candidate=__atlas.build.draft.pieces.find(piece=>piece.id===id)?.transform.position;
      return candidate&&candidate.some((value,index)=>Math.abs(value-position[index])>.1);
    },{id:rotated.id,position:rotated.transform.position});
    const moved=await placedPiece(page);
    assert.equal(moved.id,initial.id);
    assert.equal(moved.transform.scale,scaled.transform.scale);
    assert.equal(moved.transform.yaw,rotated.transform.yaw);
    const movement=await page.evaluate(()=>window.roomModelMoves);
    assert(movement.includes('world')&&movement.includes('rotate')&&movement.includes('scale'));
    assert.deepEqual(await catalog(page,home,initial),{pieces:[],blocks:[]});
    proof.gestures={initial:initial.transform,scaled:scaled.transform,rotated:rotated.transform,moved:moved.transform,trustedTargets:[...new Set(movement)]};
    await shot('02-edited-draft');
    console.log('PASS trusted touch scale, rotate and direct canvas move edit the same draft piece');

    await dock.locator('[data-builder-action=review]').click();
    await dock.getByRole('heading',{name:'Review publication'}).waitFor();
    await dock.locator('[data-builder-action=publish]').click();
    const status=dock.locator('.builder-status').filter({hasText:/Published · Receipt/});
    await status.waitFor();
    proof.publication=await status.innerText();
    proof.publicationReceipt=await page.evaluate(async room=>{
      const {BUILDER_STORAGE}=await import('./src/builder.js');
      const entries=JSON.parse(localStorage.getItem(BUILDER_STORAGE)).receipts;
      const receipt=entries.findLast(entry=>entry.action==='build_published'&&entry.diff.roomKey===room);
      return receipt?`builder:${receipt.hash}`:null;
    },home);
    assert.match(proof.publicationReceipt??'',/^builder:[a-f0-9]{64}$/);
    const published=await catalog(page,home,initial);
    assert.equal(published.pieces.length,1);
    assert.equal(published.blocks.length,1);
    assert.deepEqual(published.pieces[0].transform,moved.transform);
    await dock.getByRole('button',{name:'Back to visiting'}).click();
    await enterPlaceByAddress(page,drive);
    await enterPlaceByAddress(page,home);
    const shown=await readSceneModel(page,false);
    assert.equal(shown.length,1);
    assert.equal(shown[0].hasPlaceholder,false);
    near(shown[0].scale[0],moved.transform.scale);
    near(shown[0].rotation,moved.transform.yaw);
    near(shown[0].bounds.min[1],0);
    assert.deepEqual((await catalog(page,home,initial)).pieces[0].transform,moved.transform);
    proof.reentry=shown[0];
    console.log('PASS review and publication preserve the one transformed model across re-entry');
    proof.doorway=await apertureAndWalk(page,home,()=>shot('03-published-after-reentry'));
    await page.evaluate(({arrived,yaw})=>__atlas.position(arrived.position.x,arrived.position.z,yaw+Math.PI),proof.doorway);
    await shot('04-inside-mesh-aperture');
    console.log('PASS the authored mesh aperture is clear and the walk stays inside the same Atlas Place');

    await enterPlaceByAddress(page,drive);
    const small=await openSources(page,drive);
    await uploadRoom(page,small,bytes);
    const beforeRefusal=await atlasReceiptCount(page);
    await small.say('Place model');
    const refusal=small.dialog.getByText(/(no|not enough).*open ground|doesn.t fit|too large/i).last();
    await refusal.waitFor();
    proof.refusal=await refusal.innerText();
    assert.equal(await page.evaluate(()=>__atlas.build.draft.pieces.filter(piece=>piece.kind==='hosted-model').length),0);
    assert.equal(await atlasReceiptCount(page),beforeRefusal);
    await shot('05-no-fit-in-drive');
    console.log('PASS the same full-size file receives a clear refusal in the smaller Drive room');
    assert.deepEqual(proof.errors,[]);
    if(useServed){
      proof.build=await page.evaluate(()=>atlasDiagnostics().build);
      if(process.env.ATLAS_EXPECT_STAMP)assert.equal(proof.build,process.env.ATLAS_EXPECT_STAMP);
    }
    proof.result='pass';
  }catch(error){
    proof.result='fail';proof.failure=error.message;
    proof.where=await page.evaluate(()=>({room:window.atlasStatus?.().room,
      dialog:document.querySelector('dialog.sources-dialog[open]')?.innerText,
      build:document.querySelector('#builder-hud:not([hidden])')?.innerText})).catch(()=>null);
    await shot('failure').catch(()=>{});
    throw error;
  }finally{
    if(evidenceDir)await writeFile(resolve(evidenceDir,'evidence.json'),JSON.stringify(proof,null,2)+'\n');
    console.log(JSON.stringify(proof));
    await browser.close();
  }
}

main().catch(error=>{console.error(error);process.exitCode=1;});
