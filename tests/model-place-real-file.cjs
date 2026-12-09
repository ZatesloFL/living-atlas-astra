// Explicit, local-only geometry proof. The supplied GLB is never uploaded or
// committed. This is not the Atlas entry/crossing acceptance test.
const assert = require('node:assert/strict');
const {readFile,mkdir,writeFile} = require('node:fs/promises');
const {createServer} = require('node:http');
const {createHash} = require('node:crypto');
const {resolve,dirname,sep} = require('node:path');
const {chromium} = require(process.env.ATLAS_PLAYWRIGHT_MODULE || 'playwright-core');

const repo = resolve(__dirname,'..'), input = process.env.ATLAS_MODEL_FILE;
const output = process.env.ATLAS_MODEL_EVIDENCE;
if (!input || !output) throw new Error('Set ATLAS_MODEL_FILE and ATLAS_MODEL_EVIDENCE for this explicit local proof.');
const html = `<!doctype html><meta charset="utf-8"><style>
body{margin:0;background:#18252b;color:#eee;font:15px system-ui}canvas{display:block;width:100vw;height:100vh}
aside{position:fixed;top:12px;left:12px;right:12px;background:#17242dee;padding:14px;border-radius:8px}
small{display:block;margin-top:6px;color:#bed0d5}</style><canvas></canvas>
<aside>Drive Library · supplied GLB<small>Geometry inspection only. No Atlas Place entered or crossing receipt issued.</small></aside>`;

async function main() {
  const bytes = await readFile(input), sha256 = createHash('sha256').update(bytes).digest('hex');
  await mkdir(output,{recursive:true});
  const server = createServer(async (request,response) => {
    try {
      const path = new URL(request.url,'http://localhost').pathname;
      if (path === '/') { response.setHeader('Content-Type','text/html'); response.end(html); return; }
      if (path === '/fixture.glb') { response.setHeader('Content-Type','model/gltf-binary'); response.end(bytes); return; }
      const file = resolve(repo,'.'+decodeURIComponent(path));
      if (!['src','vendor'].some(folder=>file.startsWith(resolve(repo,folder)+sep)) || !file.endsWith('.js')) {
        response.writeHead(404); response.end(); return;
      }
      response.setHeader('Content-Type','text/javascript'); response.end(await readFile(file));
    } catch { response.writeHead(404); response.end(); }
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin = 'http://127.0.0.1:'+server.address().port;
  const browser = await chromium.launch({executablePath:process.env.ATLAS_CHROMIUM || '/usr/bin/chromium',
    args:['--no-sandbox','--enable-unsafe-swiftshader']});
  try {
    const page = await browser.newPage({viewport:{width:1000,height:760},deviceScaleFactor:1});
    const errors=[]; page.on('pageerror',error=>errors.push(error.message));
    await page.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort());
    await page.goto(origin);
    const proof = await page.evaluate(async () => {
      const THREE = await import('/vendor/three/three.module.min.js');
      const {GLTFLoader} = await import('/vendor/three/loaders/GLTFLoader.js');
      const {modelTriangles,measureModelPlaceAsync,modelDoorIntent} = await import('/src/model-place-geometry.js');
      const {ModelPlaceCollision} = await import('/src/model-place-collision.js');
      const bytes = await (await fetch('/fixture.glb')).arrayBuffer();
      const model = await new GLTFLoader().parseAsync(bytes,'');
      const scene = new THREE.Scene(); scene.background = new THREE.Color('#1c2930'); scene.add(model.scene);
      scene.add(new THREE.HemisphereLight(0xd7e6ff,0x6b5241,2));
      const light = new THREE.DirectionalLight(0xffd4a2,3); light.position.set(-5,9,8);scene.add(light);
      const renderer = new THREE.WebGLRenderer({canvas:document.querySelector('canvas'),antialias:true});
      renderer.setSize(innerWidth,innerHeight);renderer.outputColorSpace=THREE.SRGBColorSpace;
      const camera = new THREE.PerspectiveCamera(55,innerWidth/innerHeight,.05,80);
      camera.position.set(10,6.5,12);camera.lookAt(0,2,0);renderer.render(scene,camera);
      const before = {calls:renderer.info.render.calls,triangles:renderer.info.render.triangles};
      const t = performance.now(),surface=modelTriangles(model.scene),extractionMs=performance.now()-t;
      const start=performance.now(),measurement=await measureModelPlaceAsync(surface),workerElapsedMs=performance.now()-start;
      const indexStart=performance.now(),collision=new ModelPlaceCollision(surface),indexMs=performance.now()-indexStart;
      if (measurement.status!=='measured') throw new Error(measurement.question);
      const door=measurement.doorway,axis=door.outward[0]?0:2,tangent=axis===0?2:0,baseFloor=measurement.bounds.min[1];
      const outside=[...door.center],inside=[...door.center];
      outside[axis]+=door.outward[axis]*1.5;outside[1]=baseFloor;
      inside[axis]-=door.outward[axis]*1.5;
      function walkRoute(from,to) {
        let at=from;const intents=[];
        for(let step=1;step<=60;step++) {
          const target=from.map((value,i)=>value+(to[i]-value)*step/60);
          const next=collision.walk(at,target,{baseFloor});if(!next)return null;
          const intent=modelDoorIntent(door,at,next);if(intent)intents.push(intent.direction);
          at=next;
        }
        return {at,intents};
      }
      const enter=walkRoute(outside,inside);
      const exit=enter&&walkRoute(enter.at,outside);
      const wallFrom=[...outside],wallTo=[...inside];wallFrom[tangent]+=door.width/2+1;wallTo[tangent]+=door.width/2+1;
      const nearOutside=[...door.center],nearInside=[...door.center];
      nearOutside[axis]+=.4*door.outward[axis];nearInside[axis]-=.4*door.outward[axis];
      const entryIntent=modelDoorIntent(door,nearOutside,nearInside),exitIntent=modelDoorIntent(door,nearInside,nearOutside);
      const highOutside=[...nearOutside],highInside=[...nearInside];highOutside[1]+=2;highInside[1]+=2;
      const wallBlocked=collision.walk(wallFrom,wallTo,{baseFloor})===null;
      const roofBlocked=!collision.segmentClear(inside,[inside[0],measurement.bounds.max[1]+1,inside[2]]);
      const raisedDoorRefused=modelDoorIntent(door,highOutside,highInside)===null;
      const checks={walkThroughOpening:!!enter,walkBackThroughOpening:!!exit,wallBlocked,roofBlocked,raisedDoorRefused,
        entryIntent:entryIntent?.direction,exitIntent:exitIntent?.direction,
        oneIntentEntering:enter?.intents.join(',')==='enter',oneIntentExiting:exit?.intents.join(',')==='exit'};
      const samples=[],candidates=[],tested=[];
      for(let i=0;i<4500;i++) {
        const x=measurement.interior.min[0]+(i*37%101)/100*(measurement.interior.max[0]-measurement.interior.min[0]);
        const z=measurement.interior.min[2]+(i*61%103)/102*(measurement.interior.max[2]-measurement.interior.min[2]);
        const begin=performance.now();collision.capsuleClear([x,measurement.floor,z]);
        if(i>=500){samples.push(performance.now()-begin);candidates.push(collision.stats.lastCandidates);tested.push(collision.stats.lastTested);}
      }
      samples.sort((a,b)=>a-b);candidates.sort((a,b)=>a-b);tested.sort((a,b)=>a-b);
      const quantiles=a=>({median:a[Math.floor(a.length*.5)],p95:a[Math.floor(a.length*.95)],max:a.at(-1)});
      const abort=new AbortController();const cancelled=measureModelPlaceAsync(surface,{signal:abort.signal});abort.abort();
      let cancellation=false;try{await cancelled;}catch(error){cancellation=error.name==='AbortError';}
      renderer.render(scene,camera);
      const after={calls:renderer.info.render.calls,triangles:renderer.info.render.triangles};
      window.inspectView=(insideView=false)=>{
        if(insideView){camera.position.set(inside[0],measurement.floor+1.88,inside[2]);camera.lookAt(inside[0],measurement.floor+1.65,inside[2]-door.outward[2]*4);}
        else{camera.position.set(10,6.5,12);camera.lookAt(0,2,0);}
        renderer.render(scene,camera);
      };
      return {measurement,checks,cancellation,render:{before,after},performance:{extractionMs,workerElapsedMs,indexMs,
        capsuleMs:quantiles(samples),candidateTriangles:quantiles(candidates),testedTriangles:quantiles(tested),index:collision.stats},
        scope:'Isolated geometry/physics proof, actual supplied GLB; no Atlas catalog, grants, presence or receipts changed'};
    });
    for(const [key,value] of Object.entries(proof.checks)) assert.equal(value,key==='entryIntent'?'enter':key==='exitIntent'?'exit':true,key);
    assert.equal(proof.cancellation,true);assert.deepEqual(proof.render.after,proof.render.before);assert.deepEqual(errors,[]);
    await page.screenshot({path:resolve(output,'01-library-exterior.png')});
    await page.evaluate(()=>inspectView(true));
    await page.screenshot({path:resolve(output,'02-library-interior.png')});
    const evidence={source:{sha256,bytes:bytes.length,kind:'actual owner-supplied GLB, matches the Atlas uploaded snapshot'},
      browser:'Headless Chromium, SwiftShader, desktop cloud CPU; not a phone performance claim',...proof,errors};
    await writeFile(resolve(output,'geometry.json'),JSON.stringify(evidence,null,2)+'\n');
    console.log(JSON.stringify(evidence,null,2));
  } finally { await browser.close(); await new Promise(resolve=>server.close(resolve)); }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
