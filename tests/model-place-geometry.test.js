import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../vendor/three/three.module.min.js';
import {modelTriangles,measureModelPlace,modelPlacePoint,modelDoorAtPose,modelDoorIntent} from '../src/model-place-geometry.js';
import {ModelPlaceCollision} from '../src/model-place-collision.js';

function box(root,x,y,z,w,h,d) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w,h,d));
  mesh.position.set(x,y,z); root.add(mesh); return mesh;
}
function room({twoDoors = false,window = false} = {}) {
  const root = new THREE.Group(), floor = .2, height = 3.4;
  box(root,0,.1,0,8.5,.2,6.5);
  box(root,-4,1.9,0,.25,height,6); box(root,4,1.9,0,.25,height,6);
  function front(z,opening) {
    if (!opening) return box(root,0,1.9,z,8,height,.25);
    const base = window ? 1.2 : floor, top = 2.7;
    box(root,-2.325,1.9,z,3.35,height,.25); box(root,2.325,1.9,z,3.35,height,.25);
    box(root,0,(3.6+top)/2,z,1.3,3.6-top,.25);
    if (base > floor) box(root,0,(base+floor)/2,z,1.3,base-floor,.25);
  }
  front(3,true); front(-3,twoDoors);
  box(root,0,3.65,0,8.5,.1,6.5);
  return root;
}
const near = (a,b,eps=.0001) => assert.ok(Math.abs(a-b)<eps,`${a} ≈ ${b}`);

test('the mesh opening supplies a doorway, interior floor and wall thickness without mesh names',()=>{
  const surface=modelTriangles(room()),m=measureModelPlace(surface);
  assert.equal(m.status,'measured'); assert.equal(m.kind,'suggestion');
  near(m.doorway.width,1.3); near(m.doorway.height,2.5); near(m.doorway.wallThickness,.25);
  near(m.floor,.2); near(m.doorway.center[2],3);
  assert.deepEqual(m.doorway.outward,[0,0,1]);
  near(m.interior.min[0],-3.875); near(m.interior.max[2],2.875);
});

test('ambiguous entrances, windows and no enclosing floor request a declaration, never become Places',()=>{
  const two=measureModelPlace(modelTriangles(room({twoDoors:true})));
  assert.equal(two.status,'needs-declaration'); assert.equal(two.openings.length,2); assert.match(two.question,/Which.*entrance/);
  const win=measureModelPlace(modelTriangles(room({window:true})));
  assert.equal(win.status,'needs-declaration'); assert.equal(win.openings.length,0);
  const empty=new THREE.Group(); box(empty,0,0,0,1,1,1);
  assert.equal(measureModelPlace(modelTriangles(empty)).status,'needs-declaration');
  const multiple=room(); box(multiple,0,1.6,0,8,.1,6); box(multiple,0,5,0,8,.1,6);
  assert.match(measureModelPlace(modelTriangles(multiple)).question,/Which floor/);
});

test('the same shape survives offset export origins and parent movement, yaw and scale',()=>{
  const root=room(),wrapper=new THREE.Group(); wrapper.add(root); root.position.set(14,2,-9);
  const shifted=measureModelPlace(modelTriangles(wrapper));
  near(shifted.floor,2.2); near(shifted.doorway.center[0],14); near(shifted.doorway.center[2],-6);
  const pose={position:[19,1,-20],yaw:Math.PI/3,scale:1.4},point=[-.6,.2,3];
  const mapped=modelPlacePoint(point,pose),back=modelPlacePoint(mapped,pose,true);
  back.forEach((v,i)=>near(v,point[i]));
  const before=measureModelPlace(modelTriangles(root));
  wrapper.position.set(-20,4,18); wrapper.rotation.y=2; wrapper.scale.setScalar(3.2);
  const after=measureModelPlace(modelTriangles(root));
  near(after.doorway.width,before.doorway.width); near(after.floor,before.floor);
  assert.throws(()=>modelPlacePoint(point,{...pose,scale:0}),/positive uniform scale/);
});

test('only a body passing through the actual aperture produces a door intent',()=>{
  const {doorway:d}=measureModelPlace(modelTriangles(room()));
  assert.equal(modelDoorIntent(d,[0,.2,3.3],[0,.2,2.7]).direction,'enter');
  assert.equal(modelDoorIntent(d,[0,.2,2.7],[0,.2,3.3]).direction,'exit');
  assert.equal(modelDoorIntent(d,[2,.2,3.3],[2,.2,2.7]),null);
  assert.equal(modelDoorIntent(d,[0,2,3.3],[0,2,2.7]),null);
  assert.equal(modelDoorIntent(d,[0,.2,4],[0,.2,3.5]),null);
  assert.equal(modelDoorIntent(d,[0,.2,3],[0,.2,2.7]),null,'leaving the threshold does not repeat the arriving intent');
  assert.equal(modelDoorIntent(d,[0,.2,3.3],[0,.2,2.7],{radius:.7,height:1.9}),null);
  const pose={position:[20,1,-8],yaw:Math.PI/3,scale:1.4},placed=modelDoorAtPose(d,pose);
  assert.equal(modelDoorIntent(placed,modelPlacePoint([0,.2,3.3],pose),modelPlacePoint([0,.2,2.7],pose)).direction,'enter');
  near(placed.width,1.82);near(placed.height,3.5);
  const small={...pose,scale:.5};
  assert.equal(modelDoorIntent(modelDoorAtPose(d,small),modelPlacePoint([0,.2,3.3],small),modelPlacePoint([0,.2,2.7],small)),null);
});

test('swept mesh collision permits the door and blocks walls, roof, furniture and narrow body clearance',()=>{
  const root=room(); box(root,0,.7,0,1.5,1,1);
  const collision=new ModelPlaceCollision(modelTriangles(root));
  const entered=collision.walk([0,0,4],[0,.2,1.5],{baseFloor:0});
  assert.ok(entered); assert.ok(collision.walk(entered,[0,0,4],{baseFloor:0}));
  assert.equal(collision.walk([2,0,4],[2,.2,1.5],{baseFloor:0}),null);
  assert.equal(collision.walk([0,.2,1.5],[0,.2,-1]),null);
  assert.equal(collision.segmentClear([0,.2,2],[0,5,2]),false);
  assert.equal(collision.segmentClear([2,1,2],[2,1,4]),false);
  assert.equal(collision.capsuleClear([.6,.2,3]),false);
  near(collision.ceilingAt(0,2,2.2),3.6);
  near(collision.supportAt(0,2,{fromY:.4}),.2);
  assert.ok(collision.stats.typedArrayBytes>0);
});

test('collision queries agree with an unpartitioned index across a grid of body positions',()=>{
  const surface=modelTriangles(room()),indexed=new ModelPlaceCollision(surface),all=new ModelPlaceCollision(surface,{cellSize:100});
  for(let x=-4.6;x<4.6;x+=.43)for(let z=-3.6;z<3.6;z+=.37)for(const y of [.2,1.4,3]) {
    assert.equal(indexed.capsuleClear([x,y,z]),all.capsuleClear([x,y,z]),`${x}, ${y}, ${z}`);
  }
});

test('bad or unsupported geometry and oversized indices stop before being used for movement',()=>{
  assert.throws(()=>modelTriangles(new THREE.Group()),/no static/);
  const skinned=new THREE.Group();skinned.add(new THREE.SkinnedMesh(new THREE.BoxGeometry(1,1,1)));
  assert.throws(()=>modelTriangles(skinned),/static collision/);
  assert.throws(()=>modelTriangles(room(),{maxTriangles:2}),/triangle budget/);
  assert.throws(()=>new ModelPlaceCollision(modelTriangles(room()),{maxEntries:10}),/memory budget/);
  const invalid=room();invalid.children[0].geometry.attributes.position.setX(0,NaN);
  assert.throws(()=>modelTriangles(invalid),/invalid coordinates/);
});
