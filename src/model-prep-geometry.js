import {Matrix4,Quaternion,Vector3} from '../vendor/three/three.core.min.js';
import {modelInvalid} from './model-prep-storage.js';

export const SIMPLIFICATION_ERROR = 0.005;
export const SIMPLIFICATION_MIN_FRACTION = 0.5;
const MAX_POSITION_VISITS = 8_000_000;
const MAX_WELD_VERTICES = 500_000;
const MAX_SIMPLIFY_TRIANGLES = 500_000;
const MAX_SIMPLIFY_FLOATS = 5_000_000;
const ATTRIBUTE_WEIGHTS = {NORMAL:1,TANGENT:1,TEXCOORD:1,COLOR:1};

const ensureFinite = number => {
  if (!Number.isFinite(number)) modelInvalid();
  return number;
};
const tooManyPositions = () => { throw new Error('The model has too many positions to check safely. Export fewer parts or instances.'); };

function inspectPrimitive(primitive,storage,trackEntries) {
  if (!primitive || !primitive.attributes || Array.isArray(primitive.attributes)) modelInvalid();
  const attributes=Object.entries(primitive.attributes).sort(([a],[b])=>a<b ? -1 : a>b ? 1 : 0)
    .map(([key,index])=>({key,...storage.accessor(index)}));
  const position=attributes.find(attribute=>attribute.key==='POSITION');
  const vertexCount=position?.entry.count;
  if (position?.entry.type!=='VEC3' || attributes.some(attribute=>attribute.entry.count!==vertexCount)) modelInvalid();
  const source=primitive.indices===undefined ? null : storage.accessor(primitive.indices);
  if (source && (source.entry.type!=='SCALAR' || ![5121,5123,5125].includes(source.entry.componentType) || source.entry.normalized)) modelInvalid();
  const entries=source?.entry.count??vertexCount;
  const mode=primitive.mode??4;
  if (!Number.isInteger(mode) || mode<0 || mode>6 || mode===4 && entries%3) modelInvalid();
  trackEntries(entries);
  const index=source ? source.number : offset=>offset;
  for (let i=0;i<entries;i++) if (index(i)>=vertexCount) modelInvalid();
  for (const target of primitive.targets??[]) for (const id of Object.values(target)) {
    if (storage.accessor(id).entry.count!==vertexCount) modelInvalid();
  }
  return {primitive,attributes,position,vertexCount,entries,index,mode};
}

export function inspectGeometry(json,storage) {
  let positionVisits=0;
  const trackEntries=entries=>{
    positionVisits+=entries;
    if (positionVisits>MAX_POSITION_VISITS) tooManyPositions();
  };
  const meshes=(json.meshes??[]).map(mesh=>{
    if (!Array.isArray(mesh.primitives) || !mesh.primitives.length) modelInvalid();
    return mesh.primitives.map(primitive=>inspectPrimitive(primitive,storage,trackEntries));
  });
  const dynamic=Boolean(json.animations?.length || json.skins?.length ||
    json.nodes?.some(node=>node.extensions?.EXT_mesh_gpu_instancing) ||
    meshes.some(mesh=>mesh.some(({primitive})=>primitive.targets?.length)));
  const geometryBytes=meshes.flat().reduce((total,group)=>total+group.attributes.reduce((sum,attribute)=>sum+attribute.size*group.vertexCount,0)+(group.primitive.indices===undefined ? 0 : group.entries*2),0);
  return {meshes,dynamic,geometryBytes};
}

function nodeMatrix(node) {
  const list=(array,length)=>{
    if (!Array.isArray(array) || array.length!==length) modelInvalid();
    return array.map(ensureFinite);
  };
  if (node.matrix!==undefined) {
    const matrix=list(node.matrix,16);
    if (matrix[3]!==0 || matrix[7]!==0 || matrix[11]!==0 || matrix[15]!==1) modelInvalid();
    return new Matrix4().fromArray(matrix);
  }
  const translation=new Vector3(...list(node.translation??[0,0,0],3));
  const rotation=new Quaternion(...list(node.rotation??[0,0,0,1],4));
  const scale=new Vector3(...list(node.scale??[1,1,1],3));
  if (Math.abs(rotation.lengthSq()-1)>0.01) modelInvalid();
  return new Matrix4().compose(translation,rotation,scale);
}

export function floorModel(json,geometry,apply) {
  const point=new Vector3(), min=new Vector3(), max=new Vector3();
  let positionVisits=0, rebased=0;
  for (const scene of json.scenes??[]) {
    min.set(Infinity,Infinity,Infinity);
    max.set(-Infinity,-Infinity,-Infinity);
    const seen=new Set();
    const visit=(id,parent,depth)=>{
      const node=json.nodes?.[id];
      if (!Number.isSafeInteger(id) || id<0 || !node || seen.has(id) || depth>128) modelInvalid();
      seen.add(id);
      const matrix=parent.clone().multiply(nodeMatrix(node));
      if (node.mesh!==undefined) {
        const mesh=geometry.meshes[node.mesh];
        if (!Number.isSafeInteger(node.mesh) || !mesh) modelInvalid();
        for (const {position,entries,index} of mesh) {
          positionVisits+=entries;
          if (positionVisits>MAX_POSITION_VISITS) tooManyPositions();
          for (let entry=0;entry<entries;entry++) {
            const i=index(entry);
            point.set(position.number(i,0),position.number(i,1),position.number(i,2)).applyMatrix4(matrix);
            ensureFinite(point.x);
            ensureFinite(point.y);
            ensureFinite(point.z);
            min.min(point);
            max.max(point);
          }
        }
      }
      if (node.children!==undefined && !Array.isArray(node.children)) modelInvalid();
      for (const child of node.children??[]) visit(child,matrix,depth+1);
    };
    if (scene.nodes!==undefined && !Array.isArray(scene.nodes)) modelInvalid();
    for (const id of scene.nodes??[]) visit(id,new Matrix4(),0);
    if (!apply || min.x===Infinity) continue;
    const translation=[-min.x/2-max.x/2,-min.y,-min.z/2-max.z/2].map(value=>Math.abs(value)<1e-6 ? 0 : value);
    if (translation.every(value=>value===0)) continue;
    const pivot=json.nodes.push({name:'Atlas floor pivot',translation,children:scene.nodes})-1;
    scene.nodes=[pivot];
    rebased++;
  }
  return rebased;
}

function sameVertex(attributes,a,b) {
  for (const {bytes,offset,stride,size} of attributes) {
    const start=offset+a*stride, other=offset+b*stride;
    for (let i=0;i<size;i++) if (bytes[start+i]!==bytes[other+i]) return false;
  }
  return true;
}

// Hash complete vertex tuples, then compare exact bytes on collisions. Splits
// for normals, UV seams, skin weights, and other attributes are preserved.
function weld(group) {
  const {attributes,vertexCount,entries,index}=group;
  const indices=new Uint32Array(entries), originals=new Uint32Array(vertexCount);
  const byHash=new Map(), next=new Int32Array(vertexCount), remap=new Int32Array(vertexCount).fill(-1);
  let size=0, duplicates=0;
  for (let i=0;i<entries;i++) {
    const original=index(i);
    let canonical=remap[original];
    if (canonical===-1) {
      let hash=2166136261;
      for (const {bytes,offset,stride,size:width} of attributes) {
        const start=offset+original*stride;
        for (let j=0;j<width;j++) hash=Math.imul(hash^bytes[start+j],16777619);
      }
      const head=byHash.get(hash)??-1;
      canonical=head;
      let collisions=0;
      while (canonical!==-1 && !sameVertex(attributes,original,originals[canonical])) {
        canonical=next[canonical];
        // Protect the phone from a file crafted to flood a single hash chain.
        if (++collisions>64) return null;
      }
      if (canonical===-1) {
        canonical=size++;
        originals[canonical]=original;
        next[canonical]=head;
        byHash.set(hash,canonical);
      } else duplicates++;
      remap[original]=canonical;
    }
    indices[i]=canonical;
  }
  return {indices,originals:originals.subarray(0,size),duplicates};
}

function keepsComponents(original,reduced,vertexCount) {
  const parents=Int32Array.from({length:vertexCount},(_,index)=>index);
  const root=vertex=>{
    while (parents[vertex]!==vertex) {
      parents[vertex]=parents[parents[vertex]];
      vertex=parents[vertex];
    }
    return vertex;
  };
  for (let i=0;i<original.length;i+=3) {
    const group=root(original[i]);
    parents[root(original[i+1])]=group;
    parents[root(original[i+2])]=group;
  }
  const remaining=new Uint8Array(vertexCount);
  for (let i=0;i<reduced.length;i+=3) remaining[root(reduced[i])]=1;
  return original.every(vertex=>remaining[root(vertex)]);
}

function reduceTriangles(group,welded,targetRatio,simplifier) {
  const {indices,originals}=welded;
  const target=Math.ceil(indices.length/3*targetRatio)*3;
  if (!simplifier || target>=indices.length || indices.length/3>MAX_SIMPLIFY_TRIANGLES || target<3) return indices;
  const attributes=group.attributes.filter(attribute=>attribute.key!=='POSITION');
  const weights=attributes.flatMap(({key,components})=>Array(components).fill(ATTRIBUTE_WEIGHTS[key.replace(/_\d+$/,'')]??0));
  if (weights.some(weight=>!weight) || weights.length>32 || originals.length*(weights.length+3)>MAX_SIMPLIFY_FLOATS) return indices;
  const positions=new Float32Array(originals.length*3), data=new Float32Array(originals.length*weights.length);
  const extrema=Array(6).fill(0);
  for (let i=0;i<originals.length;i++) {
    const original=originals[i];
    for (let axis=0;axis<3;axis++) {
      const value=ensureFinite(group.position.number(original,axis));
      positions[i*3+axis]=value;
      if (value<positions[extrema[axis*2]*3+axis]) extrema[axis*2]=i;
      if (value>positions[extrema[axis*2+1]*3+axis]) extrema[axis*2+1]=i;
    }
    let offset=i*weights.length;
    for (const attribute of attributes) for (let component=0;component<attribute.components;component++) {
      data[offset++]=ensureFinite(attribute.number(original,component));
    }
  }
  const locked=new Uint8Array(originals.length);
  for (const vertex of extrema) locked[vertex]=1;
  const [reduced,error]=simplifier.simplifyWithAttributes(indices,positions,3,data,weights.length,weights,locked,
    target,SIMPLIFICATION_ERROR,['LockBorder']);
  const minimum=Math.ceil(indices.length/3*SIMPLIFICATION_MIN_FRACTION)*3;
  if (!Number.isFinite(error) || error>SIMPLIFICATION_ERROR || reduced.length<minimum || reduced.length>=indices.length) return indices;
  const usedExtrema=new Set(extrema);
  for (const vertex of reduced) usedExtrema.delete(vertex);
  return usedExtrema.size || !keepsComponents(indices,reduced,originals.length) ? indices : reduced;
}

function replacePrimitive(group,welded,indices,storage) {
  const remap=new Int32Array(welded.originals.length).fill(-1), originals=[];
  const compact=indices.map(index=>{
    if (remap[index]===-1) {
      remap[index]=originals.length;
      originals.push(welded.originals[index]);
    }
    return remap[index];
  });
  for (const attribute of group.attributes) {
    const {bytes,offset,stride,size,entry,key}=attribute;
    const paddedStride=Math.ceil(size/4)*4;
    const packed=new Uint8Array(originals.length*paddedStride);
    const min=Array(attribute.components).fill(Infinity), max=Array(attribute.components).fill(-Infinity);
    for (let index=0;index<originals.length;index++) {
      const original=originals[index], start=offset+original*stride;
      packed.set(bytes.subarray(start,start+size),index*paddedStride);
      if (key==='POSITION' || entry.min || entry.max) {
        // Accessor min/max store raw component values even when normalized.
        for (let axis=0;axis<attribute.components;axis++) {
          const value=ensureFinite(attribute.rawNumber(original,axis));
          min[axis]=Math.min(min[axis],value);
          max[axis]=Math.max(max[axis],value);
        }
      }
    }
    const definition={...entry,count:originals.length,min:key==='POSITION'||entry.min ? min : undefined,max:key==='POSITION'||entry.max ? max : undefined};
    group.primitive.attributes[key]=storage.addAccessor(packed,definition,34962,paddedStride===size ? undefined : paddedStride);
  }
  // glTF does not allow the maximum value of the index component type.
  const useShort=originals.length<=65535;
  const bytes=new Uint8Array(compact.length*(useShort ? 2 : 4));
  const view=new DataView(bytes.buffer);
  for (let i=0;i<compact.length;i++) {
    if (useShort) view.setUint16(i*2,compact[i],true);
    else view.setUint32(i*4,compact[i],true);
  }
  group.primitive.indices=storage.addAccessor(bytes,{count:compact.length,componentType:useShort ? 5123 : 5125,type:'SCALAR'},34963);
}

export function optimizeGeometry(geometry,storage,targetRatio,simplifier) {
  let weldedVertices=0,rewrites=0;
  for (const mesh of geometry.meshes) for (const group of mesh) {
    if (group.mode!==4 || group.vertexCount>MAX_WELD_VERTICES || group.attributes.some(({entry})=>entry.sparse)) continue;
    const welded=weld(group);
    if (!welded) continue;
    const indices=reduceTriangles(group,welded,targetRatio,simplifier);
    if (welded.duplicates || indices.length<group.entries || welded.originals.length+welded.duplicates<group.vertexCount) {
      replacePrimitive(group,welded,indices,storage);
      weldedVertices+=welded.duplicates;
      rewrites++;
    }
  }
  return {weldedVertices,rewrites};
}
