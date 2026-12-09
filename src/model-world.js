import * as THREE from '../vendor/three/three.module.min.js';
import {isUploadSource,readHostedModel,sourceStateMessage,sourceVisible,uploadedCopyLabel} from './source-media.js';
import {sourceContext} from './source-context.js';

const activeReads=new Map();

async function readModelBytes(block,room,lens,signal) {
  const readable=()=>block?.type==='model'&&block.sourceMedia?.kind==='model'&&isUploadSource(block.source)&&
    !sourceStateMessage(block)&&sourceVisible(block,room,lens);
  if(!readable())throw new Error('The hosted model is unavailable.');
  const scope=sourceContext(lens).signal;
  signal?.throwIfAborted();
  const {owner,sourceId,itemId,sha256}=block.source;
  const key=JSON.stringify([room.id,owner,sourceId,itemId,sha256]);
  let pending=activeReads.get(key);
  if(pending?.scope!==scope) {
    const controller=new AbortController();
    pending={controller,scope,users:0};
    pending.bytes=readHostedModel(block,room,lens,{signal:controller.signal}).finally(()=>{
      if(activeReads.get(key)===pending)activeReads.delete(key);
    });
    activeReads.set(key,pending);
  }
  pending.users++;
  let subscribed=true;
  function detach() {
    if(!subscribed)return;
    subscribed=false;
    pending.users--;
    if(pending.users)return;
    // Draft and Visit can exchange worlds in one redraw. An active private
    // snapshot read can serve both, without retaining bytes after it settles.
    queueMicrotask(()=>{
      if(pending.users===0&&activeReads.get(key)===pending) {
        activeReads.delete(key);
        pending.controller.abort();
      }
    });
  }
  signal?.addEventListener('abort',detach,{once:true});
  try {
    const bytes=await pending.bytes;
    scope.throwIfAborted();
    signal?.throwIfAborted();
    if(!readable())throw new Error('The hosted model is unavailable.');
    return bytes;
  } finally {
    signal?.removeEventListener('abort',detach);
    detach();
  }
}

async function loadModel(bytes) {
  const [{GLTFLoader},{readModelDocument},buffer] = await Promise.all([
    import('../vendor/three/loaders/GLTFLoader.js'),import('./model-intake.js'),bytes.arrayBuffer(),
  ]);
  const {json} = readModelDocument(buffer,bytes.type);
  const manager = new THREE.LoadingManager();
  // The validated document may carry data URLs. Blob URLs are created by
  // GLTFLoader when it reads an embedded image buffer view.
  manager.setURLModifier(url=>{
    if(!/^(?:data:|blob:)/i.test(url))throw new Error('The uploaded model refers to a separate file.');
    return url;
  });
  return new GLTFLoader(manager).parseAsync(bytes.type==='model/gltf-binary'?buffer:json,'');
}

function releaseModel(gltf) {
  const geometries=new Set(),materials=new Set(),textures=new Set(),images=new Set(),skeletons=new Set();
  for(const scene of gltf.scenes)scene.traverse(node=>{
    if(node.geometry)geometries.add(node.geometry);
    if(node.skeleton)skeletons.add(node.skeleton);
    if(node.material)for(const material of [node.material].flat())materials.add(material);
  });
  for(const material of materials)for(const value of Object.values(material))if(value?.isTexture)textures.add(value);
  for(const texture of textures)if(texture.image?.close)images.add(texture.image);
  for(const resource of [...geometries,...materials,...textures,...skeletons])resource.dispose();
  for(const image of images)image.close();
}

function modelBounds(scene) {
  const bounds=new THREE.Box3().setFromObject(scene,true);
  if(bounds.isEmpty()||![...bounds.min,...bounds.max].every(Number.isFinite)) {
    throw new Error('The uploaded model bounds are unavailable.');
  }
  return bounds;
}

export async function measureHostedModel(block,room,lens,{signal}={}) {
  const scope=sourceContext(lens).signal;
  const bytes=await readModelBytes(block,room,lens,signal);
  scope.throwIfAborted();
  const asset=await loadModel(bytes);
  try {
    scope.throwIfAborted();
    signal?.throwIfAborted();
    asset.scene.updateMatrixWorld(true);
    const {min,max}=modelBounds(asset.scene);
    return {min:min.toArray(),max:max.toArray()};
  } finally {
    releaseModel(asset);
  }
}

function prepareModel(gltf,block,piece,marker) {
  const allowed = new Set((block.sourceMedia.modelMeasurements?.editableMaterials??[]).map(material=>material.id));
  const colors = piece.settings?.materialColors;
  const parts=[],extras=[];
  gltf.scene.traverse(node=>{
    if(node.isCamera||node.isLight){extras.push(node);return;}
    if(!node.isMesh&&!node.isLine&&!node.isPoints)return;
    node.userData.id=marker;
    node.castShadow=true;
    node.receiveShadow=true;
    parts.push(node);
    for(const material of [node.material].flat()) {
      const id=String(gltf.parser.associations.get(material)?.materials);
      if(allowed.has(id)&&material.isMeshStandardMaterial&&!material.map&&!material.vertexColors&&
          Object.hasOwn(colors??{},id)&&/^#[a-f\d]{6}$/i.test(colors[id])) {
        material.color.set(colors[id]);
      }
    }
  });
  for(const extra of extras)extra.removeFromParent();
  if(!parts.length)throw new Error('The uploaded model has no renderable parts.');
  let shadowDirty=true;
  for(const part of parts)part.onBeforeRender=renderer=>{
    if(shadowDirty&&renderer.shadowMap.enabled){
      renderer.shadowMap.needsUpdate=true;
      shadowDirty=false;
    }
  };
  return parts;
}

export function drawHostedModel(world,room,piece,block,marker) {
  if(!sourceVisible(block,room,world.lens))return;
  const scope=sourceContext(world.lens).signal;
  const anchor=new THREE.Group();
  anchor.name='Hosted model';
  anchor.userData.builderPieceId=piece.id;
  anchor.position.copy(world.transform(0,0,0));
  anchor.rotation.y=world.placement.facing;
  anchor.scale.setScalar(world.placement.scale);
  world.scene.add(anchor);

  const panel=document.createElement('canvas');
  panel.width=320;panel.height=160;
  const context=panel.getContext('2d'),texture=new THREE.CanvasTexture(panel);
  texture.colorSpace=THREE.SRGBColorSpace;
  const placeholder=new THREE.Mesh(new THREE.PlaneGeometry(1.2,.6),
    new THREE.MeshBasicMaterial({map:texture,side:THREE.DoubleSide,toneMapped:false}));
  placeholder.name='Hosted model placeholder';
  placeholder.position.y=.68;
  placeholder.userData.id=marker;
  anchor.add(placeholder);
  anchor.updateMatrixWorld(true);
  const fallbackBounds=new THREE.Box3().setFromObject(placeholder);
  world.subjectBounds.set(marker,fallbackBounds);
  world.pickables.push(placeholder);

  const status=sourceStateMessage(block),labelsBefore=world.labels.length;
  const title=world.transform(0,1,0);
  world.label(block.title??(typeof block.body==='string'?block.body:'3D model'),status||uploadedCopyLabel(block.source),
    title.x,title.y,title.z,marker,2.3,'#b2d4cf');
  const label=world.labels[labelsBefore];
  const edits=world.builderView?.editing?(world.builderModelEdits??=new Map()):null;
  edits?.set(piece.id,{anchor,label,marker});
  function message(state,text) {
    anchor.userData.sourceStatus=state;
    context.fillStyle='#172a38';
    context.fillRect(0,0,panel.width,panel.height);
    context.fillStyle='#e1ebed';
    context.textAlign='center';
    context.textBaseline='middle';
    context.font='600 23px system-ui';
    context.fillText(text,panel.width/2,panel.height/2,panel.width-28);
    texture.needsUpdate=true;
  }
  message(status?(block.state==='pending'?'pending':'unavailable'):'loading',status||'Loading uploaded model…');

  const controller=new AbortController(),{signal}=controller;
  let gltf,parts=[];
  function removePickables(objects) {
    const removed=new Set(objects);
    world.pickables=world.pickables.filter(object=>!removed.has(object));
  }
  function clearPlaceholder() {
    if(!placeholder.parent)return;
    placeholder.removeFromParent();
    removePickables([placeholder]);
    placeholder.geometry.dispose();
    placeholder.material.dispose();
    texture.dispose();
    panel.width=panel.height=1;
  }
  function dispose() {
    if(signal.aborted)return;
    scope.removeEventListener('abort',dispose);
    controller.abort();
    edits?.delete(piece.id);
    anchor.removeFromParent();
    if(label){const index=world.labels.indexOf(label);if(index!==-1)world.labels.splice(index,1);}
    world.subjectBounds.delete(marker);
    clearPlaceholder();
    removePickables(parts);
    if(gltf){releaseModel(gltf);gltf=null;}
  }
  scope.addEventListener('abort',dispose,{once:true});
  world.dynamicResources.push({dispose});
  if(status)return;

  void (async()=>{
    let asset;
    try {
      const bytes=await readModelBytes(block,room,world.lens,signal);
      signal.throwIfAborted();
      asset=await loadModel(bytes);
      signal.throwIfAborted();
      const drawables=prepareModel(asset,block,piece,marker);
      anchor.add(asset.scene);
      anchor.updateMatrixWorld(true);
      const bounds=modelBounds(asset.scene);
      clearPlaceholder();
      for(const drawable of drawables)world.pickables.push(drawable);
      world.subjectBounds.set(marker,bounds);
      if(label){bounds.getCenter(label.position);label.position.y=bounds.max.y+.25;}
      parts=drawables;
      gltf=asset;
      anchor.userData.sourceStatus='ready';
    } catch {
      if(asset){asset.scene?.removeFromParent();releaseModel(asset);}
      if(!signal.aborted)message('unavailable','Uploaded model unavailable.');
    }
  })();
}
