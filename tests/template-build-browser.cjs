const assert=require('node:assert/strict');
const {mkdir,readFile,writeFile}=require('node:fs/promises');
const {resolve,extname,sep}=require('node:path');
const {chromium}=require(process.env.ATLAS_PLAYWRIGHT_MODULE||'playwright-core');
const completeArrival=require('./arrival-setup.cjs');
const {enterPlaceByAddress}=require('./atlas-build-browser-controls.cjs');

const root=resolve(__dirname,'..'),origin='https://zateslofl.github.io',prefix='/living-atlas-astra/';
const assetTypes={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json',
  '.svg':'image/svg+xml','.jpg':'image/jpeg','.png':'image/png','.webp':'image/webp'};
const output=process.env.ATLAS_TEMPLATE_EVIDENCE;
const viewport={width:393,height:852};
const proof={mode:'local Chromium, checkout assets, offline synthetic owner',viewport,blockedRequests:[],errors:[]};

async function offline(context){
  await context.route('**/*',async route=>{
    const {origin:host,pathname}=new URL(route.request().url());
    if(host!==origin||!pathname.startsWith(prefix)||route.request().method()!=='GET'){
      proof.blockedRequests.push(host+pathname);return route.abort();
    }
    const file=resolve(root,decodeURIComponent(pathname.slice(prefix.length))||'index.html');
    assert(file.startsWith(root+sep));
    try{await route.fulfill({status:200,contentType:assetTypes[extname(file)],body:await readFile(file)});}
    catch(error){if(error.code!=='ENOENT')throw error;await route.fulfill({status:404});}
  });
}

async function panel(dock,name){
  const tab=dock.locator('[data-builder-action=panel][data-value='+JSON.stringify(name)+']');
  if(await tab.getAttribute('aria-pressed')!=='true')await tab.click();
}

async function build(page,room){
  await page.locator('#build-button').click();
  await page.waitForFunction(id=>__atlas.build.draft?.roomKey===id,room);
  return page.locator('#builder-hud');
}

async function placeOnBlueprint(page,dock,local,kind){
  await dock.locator('[data-builder-action=camera][data-value="top-down"]').click();
  if(await dock.getByRole('button',{name:'Hide panel'}).isVisible())await dock.getByRole('button',{name:'Hide panel'}).click();
  const pointer=await page.evaluate(([x,z])=>{
    const pick=(x,y)=>__atlas.build.api.pickBuildPosition({x,y});
    const cx=innerWidth/2,cy=innerHeight/2;
    const at=pick(cx,cy),right=pick(cx+40,cy),below=pick(cx,cy+40);
    const xx=(right.x-at.x)/40,xz=(right.z-at.z)/40,yx=(below.x-at.x)/40,yz=(below.z-at.z)/40;
    const d=xx*yz-xz*yx,dx=x-at.x,dz=z-at.z;
    const point={x:cx+(dx*yz-dz*yx)/d,y:cy+(dz*xx-dx*xz)/d};
    return {point,hit:pick(point.x,point.y),target:document.elementFromPoint(point.x,point.y)?.id};
  },local);
  assert.equal(pointer.target,'world',JSON.stringify(pointer));
  assert(Math.hypot(pointer.hit.x-local[0],pointer.hit.z-local[1])<.06,JSON.stringify(pointer));
  const previous=await page.evaluate(()=>__atlas.build.draft.pieces.map(piece=>piece.id));
  await page.touchscreen.tap(pointer.point.x,pointer.point.y);
  const result=await page.waitForFunction(({previous,kind})=>
    __atlas.build.draft.pieces.find(piece=>piece.kind===kind&&!previous.includes(piece.id)),{previous,kind});
  return result.jsonValue();
}

async function publish(page,dock,room){
  await dock.getByRole('button',{name:'Review & publish',exact:true}).click();
  await dock.getByRole('heading',{name:'Review publication'}).waitFor();
  await dock.getByRole('button',{name:'Publish this draft',exact:true}).click();
  const status=dock.locator('.builder-status:not([hidden])');
  await status.waitFor();
  const message=await status.innerText();
  assert.match(message,/^Published · Receipt/);
  const receipt=await page.evaluate(async room=>{
    const {BUILDER_STORAGE}=await import('./src/builder.js');
    const {verifyChain}=await import('./src/ledger.js');
    const {receipts}=JSON.parse(localStorage.getItem(BUILDER_STORAGE));
    const entry=receipts.findLast(item=>item.action==='build_published'&&item.diff.roomKey===room);
    return {hash:entry.hash,chain:(await verifyChain(receipts)).valid,pieces:entry.diff.pieces};
  },room);
  assert(receipt.chain);
  assert.match(message,new RegExp(receipt.hash.slice(0,8)));
  await dock.getByRole('button',{name:'Back to visiting',exact:true}).click();
  await page.waitForFunction(()=>!document.body.classList.contains('build-mode')&&__atlas.state().viewpoint.ready);
  return receipt;
}

async function roomRecord(page,home,piece){
  return page.evaluate(async ({home,piece})=>{
    const {ROOMS,EDGES}=await import('./src/data.js');
    const ref=ROOMS[home].kitPieces.find(item=>item.id===piece)?.ref;
    const room=ROOMS[ref?.placeId];
    if(!room)return null;
    const path=EDGES.find(edge=>edge.from===home&&edge.to===room.id&&edge.id===room.layout.interior.edge);
    return {id:room.id,title:room.title,owner:room.ownerId,parent:room.parentPlaceId,layout:room.layout,
      path,lighting:room.presentation.lighting,blocks:room.blocks.map(({id,title})=>({id,title})),
      pieces:room.kitPieces.map(({id,kind,anchor,transform})=>({id,kind,anchor,transform}))};
  },{home,piece});
}

async function enterRoom(page,record){
  await page.locator('#atlas-button').click();
  const details=page.locator('details.address-manual').filter({has:page.locator('#atlas-address')});
  if(!await details.evaluate(node=>node.open))await details.locator('summary').click();
  await page.locator('#atlas-address input').fill(record.id);
  await page.locator('#atlas-address button').click();
  await page.locator('#travel-arrival').selectOption('inside');
  const route=await page.evaluate(()=>__atlas.travel.plan().route.map(edge=>edge.id));
  assert.deepEqual(route,[record.path.id]);
  for(let i=0;i<8&&await page.locator('[data-preview]').count();i++){
    await page.locator('[data-preview]').first().click();await page.locator('[data-confirm]').click();
  }
  await page.locator('#travel-go').click();
  await page.waitForFunction(room=>atlasStatus().room===room&&!__atlas.travel.active&&__atlas.state().viewpoint.ready,record.id);
  return page.evaluate(id=>{
    const state=__atlas.state();
    const receipt=__atlas.access.data.ledgers[id].findLast(entry=>entry.actor===state.activeProfile&&entry.action==='access_used');
    return {room:state.room,scene:state.scene,position:state.position.toArray(),receipt:{hash:receipt.hash,diff:receipt.diff}};
  },record.id);
}

async function inspectRenderedRoom(page,record){
  return page.evaluate(async ({id,layout,pieces})=>{
    const {Raycaster,Vector3}=await import('./vendor/three/three.module.min.js');
    const scene=__atlas.scene(),y=layout.interior.height-.26;
    const pickWall=x=>new Raycaster(new Vector3(0,y,0),new Vector3(x,0,0)).intersectObjects(scene.children,true)[0]?.point.x;
    const fixtures=Object.fromEntries(pieces.map(piece=>{
      const frame=__atlas.viewpoint.frame(id,piece.id);
      return [piece.id,frame?{slot:frame.slot,facing:frame.facing,min:frame.bounds.min.toArray(),max:frame.bounds.max.toArray()}:null];
    }));
    return {stage:scene.userData.stage,width:pickWall(1)-pickWall(-1),fixtures};
  },record);
}

function assertRendered(value,record){
  assert.equal(value.stage.place,record.id);
  assert.equal(value.stage.preset,'Hearth');
  assert(Math.abs(value.width-record.layout.interior.width)<.06,JSON.stringify(value));
  for(const piece of record.pieces){
    assert(value.fixtures[piece.id],piece.id+' is physically present');
    const [x,,z]=piece.transform.position;
    assert(Math.hypot(value.fixtures[piece.id].slot[0]-x,value.fixtures[piece.id].slot[1]-z)<.04,piece.id+' is at its resolved anchor');
  }
}

async function main(){
  if(output)await mkdir(output,{recursive:true});
  const browser=await chromium.launch({executablePath:process.env.ATLAS_CHROMIUM||'/usr/bin/chromium',args:['--no-sandbox','--enable-unsafe-swiftshader']});
  const context=await browser.newContext({viewport,isMobile:true,hasTouch:true,reducedMotion:'reduce',serviceWorkers:'block'});
  await offline(context);
  const page=await context.newPage();
  page.setDefaultTimeout(30000);
  page.on('pageerror',error=>proof.errors.push(error.message));
  const shot=async name=>{
    if(!output)return;
    await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
    await page.screenshot({path:resolve(output,name+'.png')});
  };
  try{
    await page.goto(origin+prefix+'?test&safe&ai=local');
    await page.locator('#setup-form [name=name]').fill('Synthetic Reading Room owner');
    await page.locator('#setup-form [name=age]').fill('34');
    await completeArrival(page,{square:false});
    await page.waitForFunction(()=>atlasStatus().room.startsWith('home/')&&__atlas.state().viewpoint.ready);
    const home=await page.evaluate(()=>atlasStatus().room);
    let dock=await build(page,home);
    await panel(dock,'kit');
    await dock.getByText('Room templates and Stall',{exact:true}).click();
    await dock.getByRole('button',{name:'The Reading Room',exact:true}).click();
    const shell=await placeOnBlueprint(page,dock,[3,-1.5],'template-room');
    assert.equal(shell.settings.proportions,'Cozy');
    assert.equal(await roomRecord(page,home,shell.id),null);
    await shot('01-reading-room-draft');
    proof.roomPublication=(await publish(page,dock,home)).hash;
    const room=await roomRecord(page,home,shell.id);
    assert.equal(room.title,'The Reading Room');
    assert.equal(room.parent,home);
    assert.equal(room.path.type,'door');
    const interior=room.layout.interior;
    assert.deepEqual([interior.width,interior.depth,interior.height],[3.5,4,2.8]);
    assert.equal(interior.templateRoom.palette,'Linen');
    assert.equal(room.lighting,'Hearth');
    assert.deepEqual(room.blocks,[{id:'table',title:'Coffee Surface'},{id:'shelf',title:'Reading shelf'}]);
    proof.firstEntry=await enterRoom(page,room);
    assert.equal(proof.firstEntry.scene,interior.scene);
    assert.equal(proof.firstEntry.receipt.diff.arrival,'inside');
    assert.deepEqual([proof.firstEntry.position[0],proof.firstEntry.position[2]],interior.arrival.position);
    proof.firstRender=await inspectRenderedRoom(page,room);
    assertRendered(proof.firstRender,room);
    await shot('02-inside-cozy-reading-room');
    console.log('PASS Reading Room publishes a real door and renders a 3.5 m Hearth interior with both seed furnishings');

    dock=await build(page,room.id);
    const fixtures=[['Pinboard','pinboard',[1.4,-.15]],['Framed Print','framed-print',[1.45,-.15]],['Shelf System','shelf',[-.5,-1.8]]];
    const added=[];
    for(const [name,kind,point] of fixtures){
      await panel(dock,'kit');
      await dock.getByRole('button',{name:new RegExp('^'+name)}).click();
      added.push(await placeOnBlueprint(page,dock,point,kind));
    }
    assert.deepEqual(added.map(piece=>piece.anchor.posture),['wall','surface','floor']);
    assert.equal(added[1].anchor.hostId,added[0].id,'The print snaps to its nearest Pinboard');
    const furnishing=await publish(page,dock,room.id);
    proof.furnishingPublication=furnishing.hash;
    assert(furnishing.pieces.every(piece=>piece.anchor&&!Object.hasOwn(piece,'transform')));
    const furnished=await roomRecord(page,home,shell.id);
    const before=await inspectRenderedRoom(page,furnished);
    assertRendered(before,furnished);
    await shot('03-furnished-before-resize');

    await enterPlaceByAddress(page,home);
    dock=await build(page,home);
    await panel(dock,'outline');
    await dock.locator('[data-builder-action=select][data-value='+JSON.stringify(shell.id)+']').click();
    const inspector=dock.locator('[data-builder-form=piece]');
    assert.equal(await inspector.locator('[name="settings.width"]').inputValue(),'3.5');
    await inspector.locator('[name="settings.proportions"]').selectOption('Standard');
    assert.equal(await inspector.locator('[name="settings.width"]').inputValue(),'5');
    await inspector.getByRole('button',{name:'Apply draft edits'}).click();
    await page.waitForFunction(id=>__atlas.build.draft.pieces.find(piece=>piece.id===id)?.settings.width===5,shell.id);
    assert.equal((await roomRecord(page,home,shell.id)).layout.interior.width,3.5);
    proof.resizePublication=(await publish(page,dock,home)).hash;
    const resized=await roomRecord(page,home,shell.id);
    assert.equal(resized.id,room.id);
    assert.equal(resized.path.id,room.path.id);
    assert.deepEqual([resized.layout.interior.width,resized.layout.interior.depth,resized.layout.interior.height],[5,5,3.2]);
    const anchors=record=>record.pieces.map(({id,kind,anchor})=>({id,kind,anchor}));
    assert.deepEqual(anchors(resized),anchors(furnished));
    proof.resizeEntry=await enterRoom(page,resized);
    assert.notEqual(proof.resizeEntry.receipt.hash,proof.firstEntry.receipt.hash);
    const after=await inspectRenderedRoom(page,resized);
    assertRendered(after,resized);
    assert.notDeepEqual(after.fixtures.shelf.slot,before.fixtures.shelf.slot);
    assert.notDeepEqual(after.fixtures[added[0].id].slot,before.fixtures[added[0].id].slot);
    assert.notDeepEqual(after.fixtures[added[1].id].slot,before.fixtures[added[1].id].slot);
    assert.notDeepEqual(after.fixtures[added[2].id].slot,before.fixtures[added[2].id].slot);
    proof.resize={anchors:anchors(resized),before,after};
    await shot('04-standard-room-after-reentry');
    assert.deepEqual(proof.errors,[]);
    assert.deepEqual(proof.blockedRequests,[]);
    proof.result='pass';
    console.log('PASS the same doorway enters the resized 5 m room; all five relative anchors and rendered fixtures persist');
  }catch(error){
    proof.result='fail';proof.failure=error.message;
    proof.where=await page.evaluate(()=>({room:window.atlasStatus?.().room,diagnostics:window.atlasDiagnostics?.().errors,
      sheet:document.querySelector('#sheet:not([hidden])')?.innerText,build:document.querySelector('#builder-hud:not([hidden])')?.innerText,
      draft:window.__atlas?.build.draft?.template})).catch(()=>null);
    await shot('failure').catch(()=>{});
    throw error;
  }finally{
    if(output)await writeFile(resolve(output,'evidence.json'),JSON.stringify(proof,null,2)+'\n');
    console.log(JSON.stringify(proof));
    await browser.close();
  }
}

main().catch(error=>{console.error(error);process.exitCode=1;});
