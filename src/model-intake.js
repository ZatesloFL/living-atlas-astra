// Shared by the Sources gateway and the Three.js loader. Measurements describe
// the immutable snapshot. The reader never resolves a sidecar or a remote URL.
export const MODEL_GLB = 'model/gltf-binary';
export const MODEL_GLTF = 'model/gltf+json';
export const isModelMime = type => type===MODEL_GLB || type===MODEL_GLTF;
export const MODEL_PREFERRED_BYTES = 4 * 1024 * 1024;
export const MODEL_PREFERRED_TRIANGLES = 75000;
export const MODEL_MAX_ACCESSOR_ELEMENTS = 2_000_000;
export const MODEL_MAX_DECODED_GEOMETRY_BYTES = 96 * 1024 * 1024;
export const MODEL_MAX_TEXTURE_DIMENSION = 4096;
export const MODEL_MAX_DECODED_TEXTURE_BYTES = 128 * 1024 * 1024;

export class ModelIntakeError extends Error {
  constructor(code,extension) { super(code); this.name='ModelIntakeError'; this.extension=extension; }
}

const invalid = (code='BAD_MODEL',extension) => { throw new ModelIntakeError(code,extension); };
const integer = (value, min=0) => Number.isSafeInteger(value) && value>=min;
const object = value => value && typeof value==='object' && !Array.isArray(value);
const array = value => {
  if (value===undefined) return [];
  if (!Array.isArray(value)) invalid();
  return value;
};
const at = (items,index) => {
  if (!integer(index) || index>=items.length || !object(items[index])) invalid();
  return items[index];
};
const view = bytes => new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
const asciiAt = (bytes,offset,value) => [...value].every((letter,i)=>bytes[offset+i]===letter.charCodeAt(0));
const textureMime = new Set(['image/png','image/jpeg','image/webp']);
const bufferMime = new Set(['application/octet-stream','application/gltf-buffer']);
const blockedExtensions = new Set(['KHR_draco_mesh_compression','EXT_meshopt_compression','KHR_texture_basisu']);
// Required extensions must be supported by the pinned GLTFLoader and its
// local configuration. Optional extensions can supply a glTF core fallback.
const renderExtensions = new Set([
  'EXT_mesh_gpu_instancing','EXT_texture_webp','KHR_lights_punctual','KHR_mesh_quantization',
  'KHR_materials_anisotropy','KHR_materials_clearcoat','KHR_materials_dispersion','KHR_materials_emissive_strength',
  'KHR_materials_ior','KHR_materials_iridescence','KHR_materials_sheen','KHR_materials_specular',
  'KHR_materials_transmission','KHR_materials_unlit','KHR_materials_volume','KHR_texture_transform',
]);

function dataUri(value, allowed) {
  const match=typeof value==='string' && /^data:([a-z0-9/+.-]+);base64,([a-z0-9+/]+={0,2})$/i.exec(value);
  if (!match || !allowed.has(match[1].toLowerCase())) invalid('MODEL_EXTERNAL_RESOURCES');
  return {mimeType:match[1].toLowerCase(),data:match[2]};
}

function decodeData({data}) {
  try {
    const decoded=atob(data);
    return Uint8Array.from(decoded,letter=>letter.charCodeAt(0));
  } catch {
    invalid();
  }
}

function readGlb(bytes) {
  const header=view(bytes);
  if (bytes.length<20 || header.getUint32(0,true)!==0x46546c67 || header.getUint32(4,true)!==2 ||
      header.getUint32(8,true)!==bytes.length) invalid();
  let json, binary, offset=12;
  while (offset<bytes.length) {
    if (offset+8>bytes.length) invalid();
    const length=header.getUint32(offset,true), kind=header.getUint32(offset+4,true), start=offset+8;
    if (length%4 || start+length>bytes.length || !json && kind!==0x4e4f534a) invalid();
    if (kind===0x4e4f534a) {
      if (json) invalid();
      json=bytes.subarray(start,start+length);
    } else if (kind===0x004e4942) {
      if (binary) invalid();
      binary=bytes.subarray(start,start+length);
    }
    offset=start+length;
  }
  return {jsonBytes:json,binary};
}

export function readModelDocument(input,contentType) {
  if (!isModelMime(contentType)) invalid();
  const bytes=input instanceof Uint8Array ? input : new Uint8Array(input);
  const {jsonBytes,binary}=contentType===MODEL_GLB ? readGlb(bytes) : {jsonBytes:bytes};
  let json;
  try { json=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(jsonBytes)); }
  catch { invalid(); }
  if (!object(json) || !object(json.asset) || json.asset.version!=='2.0' ||
      json.asset.minVersion!==undefined && json.asset.minVersion!=='2.0') invalid();
  for (const extension of array(json.extensionsUsed)) {
    if (typeof extension!=='string') invalid();
    if (blockedExtensions.has(extension)) invalid('MODEL_UNSUPPORTED_EXTENSION',extension);
  }
  for (const extension of array(json.extensionsRequired)) {
    if (!renderExtensions.has(extension)) invalid('MODEL_UNSUPPORTED_EXTENSION');
  }
  for (const [index,buffer] of array(json.buffers).entries()) {
    if (!object(buffer) || !integer(buffer.byteLength,1)) invalid();
    if (buffer.uri!==undefined) dataUri(buffer.uri,bufferMime);
    else if (index!==0 || !binary || binary.length<buffer.byteLength || binary.length>buffer.byteLength+3) invalid();
  }
  for (const image of array(json.images)) {
    if (!object(image) || (image.uri===undefined)===(image.bufferView===undefined)) invalid();
    if (image.uri!==undefined) dataUri(image.uri,textureMime);
    else if (!textureMime.has(image.mimeType)) invalid('MODEL_UNSUPPORTED_EXTENSION');
  }
  return {json,binary};
}

function imageSize(bytes,mimeType) {
  const data=view(bytes);
  if (mimeType==='image/png') {
    if (bytes.length>=24 && data.getUint32(0)===0x89504e47 && data.getUint32(4)===0x0d0a1a0a &&
        data.getUint32(8)===13 && asciiAt(bytes,12,'IHDR')) return [data.getUint32(16),data.getUint32(20)];
  } else if (mimeType==='image/jpeg') {
    if (bytes[0]!==0xff || bytes[1]!==0xd8) invalid();
    for (let offset=2;offset+3<bytes.length;) {
      if (bytes[offset++]!==0xff) invalid();
      while (bytes[offset]===0xff) offset++;
      const marker=bytes[offset++];
      if (offset+2>bytes.length) invalid();
      const length=data.getUint16(offset);
      if (length<2 || offset+length>bytes.length) invalid();
      if (marker>=0xc0 && marker<=0xcf && ![0xc4,0xc8,0xcc].includes(marker) && length>=8) {
        return [data.getUint16(offset+5),data.getUint16(offset+3)];
      }
      if (marker===0xda || marker===0xd9) break;
      offset+=length;
    }
  } else if (bytes.length>=20 && asciiAt(bytes,0,'RIFF') && asciiAt(bytes,8,'WEBP') && data.getUint32(4,true)+8===bytes.length) {
    const u24 = offset => bytes[offset] + (bytes[offset+1]<<8) + (bytes[offset+2]<<16);
    for (let offset=12;offset+8<=bytes.length;) {
      const length=data.getUint32(offset+4,true), start=offset+8;
      if (start+length>bytes.length) invalid();
      if (asciiAt(bytes,offset,'VP8X') && length>=10) return [u24(start+4)+1,u24(start+7)+1];
      if (asciiAt(bytes,offset,'VP8L') && length>=5 && bytes[start]===0x2f) {
        const bits=data.getUint32(start+1,true);
        return [(bits&0x3fff)+1,((bits>>>14)&0x3fff)+1];
      }
      if (asciiAt(bytes,offset,'VP8 ') && length>=10 && bytes[start+3]===0x9d && bytes[start+4]===1 && bytes[start+5]===0x2a) {
        return [data.getUint16(start+6,true)&0x3fff,data.getUint16(start+8,true)&0x3fff];
      }
      offset=start+length+length%2;
    }
  }
  invalid();
}

function textureSizes(json,binary) {
  const buffers=array(json.buffers).map(buffer=>{
    const bytes=buffer.uri===undefined ? binary : decodeData(dataUri(buffer.uri,bufferMime));
    if (bytes.length<buffer.byteLength) invalid();
    return bytes.subarray(0,buffer.byteLength);
  });
  const bufferViews=array(json.bufferViews).map(bufferView=>{
    if (!object(bufferView)) invalid();
    const {buffer,byteLength,byteOffset=0}=bufferView;
    if (!integer(buffer) || !integer(byteLength,1) || !integer(byteOffset) ||
        !buffers[buffer] || byteOffset+byteLength>buffers[buffer].length) invalid();
    return buffers[buffer].subarray(byteOffset,byteOffset+byteLength);
  });
  let imagePixels=0;
  const images=array(json.images).map(image=>{
    let mimeType=image.mimeType, bytes;
    if (image.uri===undefined) {
      bytes=bufferViews[image.bufferView];
      if (!integer(image.bufferView) || !bytes) invalid();
    } else {
      const embedded=dataUri(image.uri,textureMime);
      mimeType=embedded.mimeType;
      bytes=decodeData(embedded);
    }
    const [width,height]=imageSize(bytes,mimeType);
    if (!width || !height) invalid();
    if (width>MODEL_MAX_TEXTURE_DIMENSION || height>MODEL_MAX_TEXTURE_DIMENSION) invalid('MODEL_TEXTURE_MEMORY');
    imagePixels += width*height;
    if (imagePixels*16/3>MODEL_MAX_DECODED_TEXTURE_BYTES) invalid('MODEL_TEXTURE_MEMORY');
    return {width,height,bytes:bytes.length,mimeType};
  });
  let texturePixels=0;
  return array(json.textures).map(texture=>{
    if (!object(texture)) invalid();
    const source=texture.extensions?.EXT_texture_webp?.source ?? texture.source;
    const image=at(images,source);
    texturePixels += image.width*image.height;
    if (texturePixels*16/3>MODEL_MAX_DECODED_TEXTURE_BYTES) invalid('MODEL_TEXTURE_MEMORY');
    return image;
  });
}

function srgbHex(rgb) {
  const encode = value => Math.round(255*(value<=0.0031308 ? value*12.92 : 1.055*value**(1/2.4)-0.055));
  return '#'+rgb.slice(0,3).map(value=>encode(value).toString(16).padStart(2,'0')).join('');
}

const componentSizes=new Map([[5120,1],[5121,1],[5122,2],[5123,2],[5125,4],[5126,4]]);
const accessorShapes=new Map([
  ['SCALAR',[1,1]],['VEC2',[1,2]],['VEC3',[1,3]],['VEC4',[1,4]],['MAT2',[2,2]],['MAT3',[3,3]],['MAT4',[4,4]],
]);

function countAccessor(accessor,bufferViews) {
  const {count,type,bufferView,componentType,byteOffset=0,sparse}=accessor;
  const componentSize=componentSizes.get(componentType), shape=accessorShapes.get(type);
  if (!integer(count,1) || !integer(byteOffset) || !componentSize || !shape) invalid();
  const [columns,rows]=shape;
  const size=columns===1 ? rows*componentSize : columns*Math.ceil(rows*componentSize/4)*4;
  if (count>MODEL_MAX_ACCESSOR_ELEMENTS) invalid('MODEL_GEOMETRY_MEMORY');
  if (bufferView!==undefined) {
    const {byteLength,byteStride=size,byteOffset:viewOffset=0}=at(bufferViews,bufferView);
    if (!integer(byteStride,size) || byteStride%componentSize || (viewOffset+byteOffset)%componentSize ||
        byteOffset+(count-1)*byteStride+size>byteLength) invalid();
  }
  if (sparse!==undefined) {
    if (!object(sparse) || !integer(sparse.count,1) || sparse.count>count || !object(sparse.indices) || !object(sparse.values)) invalid();
    const indexSize=componentSizes.get(sparse.indices.componentType);
    if (![5121,5123,5125].includes(sparse.indices.componentType)) invalid();
    for (const [data,itemSize] of [[sparse.indices,indexSize],[sparse.values,size]]) {
      const offset=data.byteOffset??0, {byteLength}=at(bufferViews,data.bufferView);
      if (!integer(offset) || offset+sparse.count*itemSize>byteLength) invalid();
    }
  }
  return {count,decodedBytes:count*size};
}

function sceneMeasurements(json,accessorCounts) {
  const nodes=array(json.nodes), meshes=array(json.meshes), materials=array(json.materials), accessors=array(json.accessors);
  const scene=at(array(json.scenes),json.scene??0), reach=[...array(scene.nodes)], visited=new Set();
  const usedMeshes=new Map(), materialsUsed=new Map();
  let triangleCount=0, meshInstances=0, meshNodeCount=0;
  const count = index => {
    at(accessors,index);
    return accessorCounts[index];
  };
  while (reach.length) {
    const index=reach.pop(), node=at(nodes,index);
    if (visited.has(index)) invalid();
    visited.add(index);
    for (const child of array(node.children)) reach.push(child);
    if (node.mesh===undefined) continue;
    meshNodeCount++;
    const mesh=at(meshes,node.mesh);
    if (!usedMeshes.has(node.mesh)) {
      let triangles=0;
      const primitives=array(mesh.primitives);
      if (!primitives.length) invalid();
      for (const primitive of primitives) {
        if (!object(primitive) || !object(primitive.attributes)) invalid();
        if (at(accessors,primitive.attributes.POSITION).type!=='VEC3') invalid();
        const vertices=count(primitive.attributes.POSITION);
        if (primitive.indices!==undefined) {
          const indices=at(accessors,primitive.indices);
          if (indices.type!=='SCALAR' || ![5121,5123,5125].includes(indices.componentType)) invalid();
        }
        const entries=primitive.indices===undefined ? vertices : count(primitive.indices);
        const mode=primitive.mode??4;
        if (!integer(mode) || mode>6 || mode===4 && entries%3) invalid();
        if (mode===4) triangles+=entries/3;
        else if (mode===5 || mode===6) triangles+=Math.max(0,entries-2);
        if (primitive.material!==undefined) {
          at(materials,primitive.material);
          materialsUsed.set(primitive.material,materialsUsed.get(primitive.material) || primitive.attributes.COLOR_0!==undefined);
        }
      }
      usedMeshes.set(node.mesh,triangles);
    }
    const instancing=node.extensions?.EXT_mesh_gpu_instancing;
    let instances=1;
    if (instancing!==undefined) {
      if (!object(instancing) || !object(instancing.attributes)) invalid();
      const counts=Object.values(instancing.attributes).map(count);
      if (!counts.length || counts.some(value=>value!==counts[0])) invalid();
      instances=counts[0];
    }
    meshInstances+=instances;
    triangleCount+=usedMeshes.get(node.mesh)*instances;
    if (!integer(meshInstances) || !integer(triangleCount)) invalid();
    if (meshInstances>MODEL_MAX_ACCESSOR_ELEMENTS || triangleCount>8*MODEL_MAX_ACCESSOR_ELEMENTS) invalid('MODEL_GEOMETRY_MEMORY');
  }
  if (!meshInstances) invalid();
  const editableMaterials=[];
  materials.forEach((material,index)=>{
    if (!materialsUsed.has(index) || materialsUsed.get(index) || Object.keys(material.extensions??{}).length ||
        material.pbrMetallicRoughness?.baseColorTexture!==undefined) return;
    const color=material.pbrMetallicRoughness?.baseColorFactor??[1,1,1,1];
    if (!Array.isArray(color) || color.length!==4 || color.some(value=>!Number.isFinite(value)||value<0||value>1)) invalid();
    const name=typeof material.name==='string' ? material.name.replace(/[\p{Cc}\p{Cf}]/gu,'').trim().slice(0,100) : '';
    editableMaterials.push({id:String(index),name:name || `Material ${index+1}`,color:srgbHex(color)});
  });
  return {triangleCount,meshCount:usedMeshes.size,meshInstances,meshNodeCount,materialCount:materialsUsed.size,editableMaterials};
}

export function measureModelDocument({json,binary},fileBytes) {
  const textures=textureSizes(json,binary);
  const bufferViews=array(json.bufferViews);
  let decodedBytes=0;
  const accessorCounts=array(json.accessors).map(accessor=>{
    if (!object(accessor)) invalid();
    const measured=countAccessor(accessor,bufferViews);
    decodedBytes += measured.decodedBytes;
    if (decodedBytes>MODEL_MAX_DECODED_GEOMETRY_BYTES) invalid('MODEL_GEOMETRY_MEMORY');
    return measured.count;
  });
  return {fileBytes, ...sceneMeasurements(json,accessorCounts), textureCount:textures.length,textures};
}

export function measureModel(bytes,contentType) {
  return measureModelDocument(readModelDocument(bytes,contentType),bytes.byteLength);
}
