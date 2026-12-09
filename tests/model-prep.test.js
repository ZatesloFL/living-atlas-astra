import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {MODEL_GLB,MODEL_GLTF,measureModel,readModelDocument} from '../src/model-intake.js';
import {prepareModelUpload} from '../src/model-prep.js';
import {modelStorage,packModel} from '../src/model-prep-storage.js';

const standIn=await readFile(new URL('fixtures/atlas-model-study.glb',import.meta.url));
const asFile=(json,name='export.gltf')=>new File([JSON.stringify(json)],name,{type:MODEL_GLTF,lastModified:0});
const bytes=async file=>new Uint8Array(await file.arrayBuffer());

function modelDocument(parts) {
  const data=[];
  const json={asset:{version:'2.0'},scene:0,scenes:[{nodes:[]}],nodes:[],meshes:[],materials:[],accessors:[],bufferViews:[]};
  let length=0;
  const add=(array,type,components,componentType)=>{
    const buffer=Buffer.from(array.buffer,array.byteOffset,array.byteLength);
    const bufferView=json.bufferViews.push({buffer:0,byteOffset:length,byteLength:buffer.length})-1;
    const padded=Buffer.alloc(Math.ceil(buffer.length/4)*4);
    buffer.copy(padded);
    length+=padded.length;
    data.push(padded);
    const accessor={bufferView,type,componentType,count:array.length/components};
    if (type==='VEC3') {
      accessor.min=[Infinity,Infinity,Infinity];
      accessor.max=[-Infinity,-Infinity,-Infinity];
      for (let i=0;i<array.length;i++) {
        const axis=i%3;
        accessor.min[axis]=Math.min(accessor.min[axis],array[i]);
        accessor.max[axis]=Math.max(accessor.max[axis],array[i]);
      }
    }
    return json.accessors.push(accessor)-1;
  };
  parts.forEach((part,material)=>{
    const attributes={POSITION:add(part.positions,'VEC3',3,5126)};
    if (part.uv) attributes.TEXCOORD_0=add(part.uv,'VEC2',2,5126);
    const indices=part.indices ? add(part.indices,'SCALAR',1,5123) : undefined;
    const mesh=json.meshes.push({name:part.name,primitives:[{attributes,indices,material}]})-1;
    json.materials.push({name:`Finish ${material}`,pbrMetallicRoughness:{metallicFactor:0.3,roughnessFactor:0.7,baseColorFactor:[0.4,0.5,0.6,1]}});
    json.scenes[0].nodes.push(json.nodes.push({name:part.name,mesh,...part.transform})-1);
  });
  json.buffers=[{byteLength:length,uri:`data:application/octet-stream;base64,${Buffer.concat(data).toString('base64')}`}];
  return json;
}

test('small canonical GLB retains its exact hosted bytes and measured embedded texture',async()=>{
  const prepared=await prepareModelUpload(new File([standIn],'study.glb',{type:MODEL_GLB}),MODEL_GLB);
  assert.deepEqual(Buffer.from(await bytes(prepared.file)),standIn);
  assert.deepEqual(prepared.before,prepared.after);
  assert.deepEqual(prepared.after.textures,[{width:64,height:64,bytes:191,mimeType:'image/png'}]);
  assert.deepEqual(prepared.changes,[]);
});

test('welds full attribute matches, preserves UV seams and distinct PBR parts, and sets transformed bounds at the floor',async()=>{
  const json=modelDocument([
    {name:'Front',positions:new Float32Array([0,0,0, 2,0,0, 2,2,0, 0,0,0, 2,2,0, 0,2,0]),
      uv:new Float32Array([0,0, 1,0, 1,1, 0,0, 0.5,1, 0,1]),transform:{translation:[5,3,6],scale:[2,2,1]}},
    {name:'Side',positions:new Float32Array([0,0,0, 2,0,0, 0,2,0]),transform:{translation:[5,4,6]}},
  ]);
  const first=await prepareModelUpload(asFile(json),MODEL_GLTF);
  const second=await prepareModelUpload(asFile(json),MODEL_GLTF);
  assert.deepEqual(await bytes(first.file),await bytes(second.file));
  assert.equal(first.file.name,'export.glb');
  assert.equal(first.after.triangleCount,3);
  assert.equal(first.after.meshNodeCount,2);
  assert.equal(first.after.materialCount,2);
  assert.ok(first.changes.some(change=>change.includes('Welded 1 duplicate')));
  const {json:output}=readModelDocument(await bytes(first.file),MODEL_GLB);
  assert.equal(output.buffers[0].uri,undefined);
  assert.deepEqual(output.materials,json.materials);
  assert.equal(output.meshes[0].name,'Front');
  assert.equal(output.accessors[output.meshes[0].primitives[0].attributes.POSITION].count,5);
  assert.deepEqual(output.nodes[output.scenes[0].nodes[0]].translation,[-7,-3,-6]);
  assert.deepEqual(output.nodes[output.scenes[0].nodes[0]].children,[0,1]);
  const again=await prepareModelUpload(first.file,MODEL_GLB);
  assert.deepEqual(await bytes(again.file),await bytes(first.file));
});

test('an authored grid is actually simplified toward 75,000 triangles with its boundary retained',async()=>{
  const size=200, row=size+1;
  const positions=new Float32Array(row*row*3), indices=new Uint16Array(size*size*6);
  for (let y=0;y<row;y++) for (let x=0;x<row;x++) {
    const vertex=y*row+x;
    positions.set([x/size-0.5,0,y/size-0.5],vertex*3);
    if (x<size && y<size) indices.set([vertex,vertex+1,vertex+row,vertex+1,vertex+row+1,vertex+row],(y*size+x)*6);
  }
  const prepared=await prepareModelUpload(asFile(modelDocument([{name:'Paving',positions,indices}])),MODEL_GLTF);
  assert.equal(prepared.before.triangleCount,80000);
  assert.equal(prepared.after.triangleCount,75000);
  assert.ok(prepared.changes.some(change=>change.includes('Simplified the model')));
  assert.ok(prepared.after.fileBytes<prepared.before.fileBytes);
  const {json}=readModelDocument(await bytes(prepared.file),MODEL_GLB);
  const position=json.accessors[json.meshes[0].primitives[0].attributes.POSITION];
  assert.deepEqual(position.min,[-0.5,0,-0.5]);
  assert.deepEqual(position.max,[0.5,0,0.5]);
});

test('rejects unsupported codecs, external resources, bad indices and disproportionate allocation',async()=>{
  const json=modelDocument([{name:'Part',positions:new Float32Array([0,0,0, 2,0,0, 0,2,0])}]);
  for (const extension of ['KHR_draco_mesh_compression','EXT_meshopt_compression','KHR_texture_basisu']) {
    await assert.rejects(prepareModelUpload(asFile({...json,extensionsUsed:[extension]}),MODEL_GLTF),/Draco, meshopt and KTX2/);
  }
  const external=structuredClone(json);
  external.buffers[0].uri='sidecar.bin';
  await assert.rejects(prepareModelUpload(asFile(external),MODEL_GLTF),/separate files/);
  const badIndices=modelDocument([{name:'Bad',positions:new Float32Array([0,0,0, 2,0,0, 0,2,0]),indices:new Uint16Array([0,1,4])}]);
  await assert.rejects(prepareModelUpload(asFile(badIndices),MODEL_GLTF),/invalid geometry/);
  const huge=structuredClone(json);
  huge.accessors[0]={count:2000001,componentType:5126,type:'VEC3'};
  await assert.rejects(prepareModelUpload(asFile(huge),MODEL_GLTF),/too much phone memory/);
  assert.throws(()=>measureModel(Buffer.from(JSON.stringify(huge)),MODEL_GLTF),{message:'MODEL_GEOMETRY_MEMORY'});
  const image=Buffer.alloc(24);
  image.set([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a],0);
  image.writeUInt32BE(13,8);
  image.write('IHDR',12);
  image.writeUInt32BE(16384,16);
  image.writeUInt32BE(16384,20);
  const excessive={...json,images:[{uri:`data:image/png;base64,${image.toString('base64')}`}],textures:[{source:0}]};
  await assert.rejects(prepareModelUpload(asFile(excessive),MODEL_GLTF),/textures would use too much phone memory/);
});

test('can remove unused bytes from an over-limit export and explains a model still above 16 MiB',async()=>{
  const make=()=>modelDocument([{name:'Part',positions:new Float32Array([-1,0,-1, 1,0,-1, 0,2,1])}]);
  const unused=make(), unusedStorage=modelStorage(unused);
  unusedStorage.append(new Uint8Array(16*1024*1024+1),{});
  const padded=packModel(unused,unusedStorage,false);
  const prepared=await prepareModelUpload(new File([padded],'padded.glb',{type:MODEL_GLB}),MODEL_GLB);
  assert.ok(prepared.before.fileBytes>16*1024*1024);
  assert.ok(prepared.after.fileBytes<1024);

  const texture=make(), textureStorage=modelStorage(texture);
  const {json:study,binary}=readModelDocument(standIn,MODEL_GLB);
  const studyView=study.bufferViews[study.images[0].bufferView];
  const large=new Uint8Array(16*1024*1024+1);
  large.set(binary.subarray(studyView.byteOffset,studyView.byteOffset+studyView.byteLength));
  texture.images=[{bufferView:textureStorage.append(large,{}),mimeType:'image/png'}];
  texture.textures=[{source:0}];
  texture.materials[0].pbrMetallicRoughness.baseColorTexture={index:0};
  const tooLarge=packModel(texture,textureStorage,false);
  await assert.rejects(prepareModelUpload(new File([tooLarge],'large.glb',{type:MODEL_GLB}),MODEL_GLB),/still over the 16 MiB/);
});
