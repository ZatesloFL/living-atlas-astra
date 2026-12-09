import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from '../vendor/three/three.module.min.js';
import {ROOM_PALETTES,roomGeometry,stallParameters} from '../src/template-room.js';
import {drawParametricRoom,drawParametricStall} from '../src/template-room-world.js';

const drawing = () => {
  const material=new THREE.MeshBasicMaterial(), unit=new THREE.BoxGeometry();
  const world={
    placement:{slot:[0,0],facing:0,scale:3.2},meshes:[],colliders:[],dynamicResources:[material,unit],
    add(shape,style,x,y,z,width,height,depth,color,marker,rotation=[0,0,0]) {
      const mesh=new THREE.Mesh(unit,material);
      mesh.position.set(x,y,z);mesh.scale.set(width,height,depth);mesh.rotation.set(...rotation);
      this.placeMesh(mesh);
    },
    box(...parts){this.add('box',parts[7],...parts.slice(0,7),parts[8],parts[9]);},
    placeMesh(mesh) {
      mesh.position.multiplyScalar(this.placement.scale);
      mesh.scale.multiplyScalar(this.placement.scale);
      mesh.updateMatrixWorld(true);
      this.meshes.push(mesh);
    },
    block(x,z,width,depth){this.colliders.push({x,z,width,depth});},
    hit(origin,direction,far) {
      const ray=new THREE.Raycaster(new THREE.Vector3(...origin),new THREE.Vector3(...direction),.01,far);
      return ray.intersectObjects(this.meshes).length>0;
    },
  };
  return world;
};

test('Room settings enforce proportion, entry, palette, stage and window limits',()=>{
  const room=roomGeometry({proportions:'Cozy',lighting:'Hearth',palette:'Sage',windows:[
    {style:'Tall',wall:'left',along:.05},{style:'Wide',wall:'back'},{style:'Skylight'},
  ]});
  assert.deepEqual([room.width,room.depth,room.height],[3.5,4,2.8]);
  assert.equal(room.lighting,'Hearth');
  assert.equal(room.palette,ROOM_PALETTES.Sage);
  assert.deepEqual(new Set(Object.values(ROOM_PALETTES).map(palette=>palette.floorMaterial)),new Set(['wood','tile','stone']));
  assert.deepEqual([room.walls.front.plane,room.walls.back.plane,room.walls.left.plane,room.walls.right.plane],[2,-2,-1.75,1.75]);
  assert.deepEqual(room.entry,{offset:0,z:2,width:1,height:2.1});
  assert.deepEqual(room.landing,{minX:-.775,maxX:.775,minZ:.5,maxZ:2});
  assert.equal(room.walls.left.openings[0].min,-1.8);
  assert.equal(room.walls.back.openings[0].max,.69);
  assert.equal(room.skylights.length,1);
  assert.throws(()=>roomGeometry({width:2.8}),/3–8 metres/);
  assert.throws(()=>roomGeometry({entryOffset:2}),/corner/);
  assert.throws(()=>roomGeometry({lighting:'golden hour'}),/Hearth/);
  assert.throws(()=>roomGeometry({windows:[{style:'Tall',wall:'front'}]}),/back or side wall/);
  assert.throws(()=>roomGeometry({windows:[{style:'Arched',wall:'back'},{style:'Tall',wall:'back'}]}),/farther apart/);
});

test('Room doorway, arch profile and roof skylight are empty in the rendered solids',()=>{
  const world=drawing();
  try {
    const room=drawParametricRoom(world,{entryOffset:.3,windows:[{style:'Arched',wall:'back'},{style:'Skylight'}]});
    assert.equal(world.placement.scale,3.2);
    const {entry,height}=room;
    assert.equal(world.hit([entry.offset,2.08,entry.z+.32],[0,0,-1],.44),false);
    assert.equal(world.hit([entry.offset,2.18,entry.z+.32],[0,0,-1],.44),true);
    assert.equal(world.hit([entry.offset+.51,1,entry.z+.32],[0,0,-1],.44),true);
    const entryColliders=world.colliders.filter(collider=>collider.z>entry.z&&collider.depth<.2);
    assert.equal(entryColliders.length,2);
    assert.ok(entryColliders.every(({x,width})=>Math.abs(entry.offset-x)-width/2>=.5-1e-8));

    assert.equal(world.hit([0,2.19,-entry.z-.32],[0,0,1],.44),false);
    assert.equal(world.hit([.45,2.19,-entry.z-.32],[0,0,1],.44),true);
    assert.equal(world.hit([0,height+.36,0],[0,-1,0],.45),false);
    assert.equal(world.hit([.8,height+.36,0],[0,-1,0],.45),true);
  } finally {
    for(const resource of world.dynamicResources)resource.dispose();
  }
});

test('Stall changes the outward shutter without scaling the fixed counter',()=>{
  assert.throws(()=>stallParameters({width:5.1}),/2.5–5 metres/);
  for(const [shutter,upperOpening] of [['Open',false],['Half',true],['Closed',true]]) {
    const world=drawing();
    try {
      drawParametricStall(world,{width:4,shutter});
      assert.equal(world.hit([0,1.94,.83],[0,0,-1],.85),upperOpening);
      assert.equal(world.hit([0,1.17,.83],[0,0,-1],.85),shutter==='Closed');
      assert.equal(world.colliders.length,1);
      assert.equal(world.colliders[0].depth,.62);
      const counter=world.meshes.find(mesh=>mesh.scale.y===.092);
      assert.equal(counter.position.y+counter.scale.y/2,1);
    } finally {
      for(const resource of world.dynamicResources)resource.dispose();
    }
  }
});
