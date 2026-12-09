const componentSize = {5120:1,5121:1,5122:2,5123:2,5125:4,5126:4};
const componentReader = {5120:'getInt8',5121:'getUint8',5122:'getInt16',5123:'getUint16',5125:'getUint32',5126:'getFloat32'};
const shape = {SCALAR:[1,1],VEC2:[1,2],VEC3:[1,3],VEC4:[1,4],MAT2:[2,2],MAT3:[3,3],MAT4:[4,4]};
const align = size => Math.ceil(size/4)*4;
const dataView = bytes => new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
export const modelInvalid = () => { throw new Error('The model contains invalid geometry. Check the export and try again.'); };

function embedded(uri) {
  const split=uri.indexOf(',');
  const decoded=atob(uri.slice(split+1));
  const bytes=new Uint8Array(decoded.length);
  for (let i=0;i<decoded.length;i++) bytes[i]=decoded.charCodeAt(i);
  return {mimeType:uri.slice(5,split-7).toLowerCase(),bytes};
}

function numericValue(reader,offset,componentType,normalized) {
  const value=reader[componentReader[componentType]](offset,true);
  if (!normalized) return value;
  switch (componentType) {
    case 5120: return Math.max(value/127,-1);
    case 5121: return value/255;
    case 5122: return Math.max(value/32767,-1);
    case 5123: return value/65535;
    default: return modelInvalid();
  }
}

function decodeAccessor(entry,views) {
  if (!entry || !shape[entry.type] || !componentSize[entry.componentType]) modelInvalid();
  const {count,componentType,type,bufferView,normalized=false,sparse}=entry;
  const width=componentSize[componentType], [columns,rows]=shape[type];
  const columnSize=columns===1 ? rows*width : align(rows*width);
  const size=columns*columnSize;
  const source=views[bufferView];
  let bytes=source?.bytes, offset=entry.byteOffset??0, stride=source?.definition?.byteStride??size;
  if (bufferView!==undefined && !source) modelInvalid();
  if (!bytes || sparse) {
    const packed=new Uint8Array(count*size);
    if (bytes) {
      for (let i=0;i<count;i++) {
        const start=offset+i*stride;
        packed.set(bytes.subarray(start,start+size),i*size);
      }
    }
    if (sparse) {
      const indices=dataView(views[sparse.indices.bufferView].bytes);
      const values=views[sparse.values.bufferView].bytes;
      let previous=-1;
      for (let i=0;i<sparse.count;i++) {
        const index=numericValue(indices,(sparse.indices.byteOffset??0)+i*componentSize[sparse.indices.componentType],sparse.indices.componentType,false);
        if (index<=previous || index>=count) modelInvalid();
        const start=(sparse.values.byteOffset??0)+i*size;
        packed.set(values.subarray(start,start+size),index*size);
        previous=index;
      }
    }
    bytes=packed;
    offset=0;
    stride=size;
  }
  const reader=dataView(bytes);
  const componentOffset=(index,component)=>offset+index*stride+Math.floor(component/rows)*columnSize+component%rows*width;
  const number=(index,component=0)=>numericValue(reader,componentOffset(index,component),componentType,normalized);
  const rawNumber=(index,component)=>numericValue(reader,componentOffset(index,component),componentType,false);
  return {entry,bytes,offset,stride,size,components:columns*rows,number,rawNumber};
}

export function modelStorage(json,binary) {
  const buffers=(json.buffers??[]).map(definition=>definition.uri===undefined ? binary : embedded(definition.uri).bytes);
  const views=(json.bufferViews??[]).map(definition=>{
    const start=definition.byteOffset??0;
    return {definition,bytes:buffers[definition.buffer].subarray(start,start+definition.byteLength)};
  });
  const cache=new Map();
  const accessor=index=>{
    if (!Number.isSafeInteger(index) || index<0) modelInvalid();
    if (!cache.has(index)) cache.set(index,decodeAccessor(json.accessors?.[index],views));
    return cache.get(index);
  };
  const append=(bytes,definition)=>views.push({bytes,definition})-1;
  const addAccessor=(bytes,definition,target,byteStride)=>json.accessors.push({
    ...definition,bufferView:append(bytes,{target,byteStride}),byteOffset:undefined,sparse:undefined,
  })-1;
  return {views,accessor,append,addAccessor};
}

function accessorReferences(json) {
  const references=[];
  for (const mesh of json.meshes??[]) for (const primitive of mesh.primitives) {
    references.push([primitive,'indices']);
    for (const attributes of [primitive.attributes,...(primitive.targets??[])]) {
      for (const attribute of Object.keys(attributes)) references.push([attributes,attribute]);
    }
  }
  for (const skin of json.skins??[]) references.push([skin,'inverseBindMatrices']);
  for (const animation of json.animations??[]) for (const sampler of animation.samplers) {
    references.push([sampler,'input'],[sampler,'output']);
  }
  for (const node of json.nodes??[]) {
    const attributes=node.extensions?.EXT_mesh_gpu_instancing?.attributes;
    for (const attribute of Object.keys(attributes??{})) references.push([attributes,attribute]);
  }
  return references;
}

function compact(items,references) {
  const retained=new Set();
  for (const [record,key] of references) {
    const index=record[key];
    if (index===undefined) continue;
    if (!Number.isSafeInteger(index) || index<0 || !items[index]) modelInvalid();
    retained.add(index);
  }
  const ordered=[...retained].sort((a,b)=>a-b);
  const addresses=new Map(ordered.map((index,address)=>[index,address]));
  for (const [record,key] of references) if (record[key]!==undefined) record[key]=addresses.get(record[key]);
  return ordered.map(index=>items[index]);
}

// Unknown optional extensions can store their own accessor or view addresses.
// In that case we preserve all addresses and only move the embedded bytes.
export function packModel(json,storage,canCompact) {
  for (const image of json.images??[]) if (image.uri!==undefined) {
    const {bytes,mimeType}=embedded(image.uri);
    image.bufferView=storage.append(bytes,{});
    image.mimeType=mimeType;
    delete image.uri;
  }
  let views=storage.views;
  if (canCompact) {
    json.accessors=compact(json.accessors??[],accessorReferences(json));
    const references=(json.images??[]).map(image=>[image,'bufferView']);
    for (const accessor of json.accessors) {
      references.push([accessor,'bufferView']);
      if (accessor.sparse) references.push([accessor.sparse.indices,'bufferView'],[accessor.sparse.values,'bufferView']);
    }
    views=compact(views,references);
  }
  let binaryLength=0;
  json.bufferViews=views.map(({bytes,definition})=>{
    const byteOffset=binaryLength;
    binaryLength+=align(bytes.length);
    if (binaryLength>48*1024*1024) throw new Error('The model has too much embedded data to check safely. Export a smaller GLB.');
    return {...definition,buffer:0,byteOffset,byteLength:bytes.length};
  });
  json.buffers=binaryLength ? [{byteLength:binaryLength}] : [];

  const jsonBytes=new TextEncoder().encode(JSON.stringify(json));
  const jsonLength=align(jsonBytes.length), binaryStart=20+jsonLength+8;
  const output=new Uint8Array(20+jsonLength+(binaryLength ? 8+binaryLength : 0));
  const header=dataView(output);
  header.setUint32(0,0x46546c67,true);
  header.setUint32(4,2,true);
  header.setUint32(8,output.length,true);
  header.setUint32(12,jsonLength,true);
  header.setUint32(16,0x4e4f534a,true);
  output.fill(0x20,20,20+jsonLength);
  output.set(jsonBytes,20);
  if (binaryLength) {
    header.setUint32(binaryStart-8,binaryLength,true);
    header.setUint32(binaryStart-4,0x004e4942,true);
    views.forEach(({bytes},index)=>output.set(bytes,binaryStart+json.bufferViews[index].byteOffset));
  }
  return output;
}
