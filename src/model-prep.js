import {
  MODEL_GLTF,MODEL_GLB,MODEL_PREFERRED_BYTES,MODEL_PREFERRED_TRIANGLES,
  ModelIntakeError,measureModelDocument,readModelDocument,
} from './model-intake.js';
import {modelStorage,packModel} from './model-prep-storage.js';
import {floorModel,inspectGeometry,optimizeGeometry,SIMPLIFICATION_MIN_FRACTION} from './model-prep-geometry.js';

export const MODEL_HARD_BYTES = 16*1024*1024;
const MAX_PREP_INPUT_BYTES = 32*1024*1024;
const SMALL_GEOMETRY_BYTES = 256*1024;

// Only these extensions have understood references in the model document.
const knownExtensions=new Set([
  'EXT_mesh_gpu_instancing','EXT_texture_webp','KHR_lights_punctual','KHR_mesh_quantization',
  'KHR_materials_anisotropy','KHR_materials_clearcoat','KHR_materials_dispersion','KHR_materials_emissive_strength',
  'KHR_materials_ior','KHR_materials_iridescence','KHR_materials_sheen','KHR_materials_specular',
  'KHR_materials_transmission','KHR_materials_unlit','KHR_materials_volume','KHR_texture_transform',
]);
const numbers=new Intl.NumberFormat('en-US');
const preparationReasons={
  BAD_MODEL:'The model is not a valid GLB or glTF 2.0 file. Check the export and try again.',
  MODEL_EXTERNAL_RESOURCES:'The model refers to separate files. Export a single GLB with its geometry and textures embedded.',
  MODEL_UNSUPPORTED_EXTENSION:'This model uses a format the Atlas cannot unpack. Export a single GLB with Draco, meshopt and KTX2 turned off and PNG or JPEG textures embedded.',
  MODEL_TEXTURE_MEMORY:'The textures would use too much phone memory. Resize them to 4,096 pixels or less on each side and reduce their combined resolution, then export again.',
  MODEL_GEOMETRY_MEMORY:'The geometry would use too much phone memory. Reduce the mesh or instance count in the export.',
};
const blockedCodecs={KHR_draco_mesh_compression:'Draco',EXT_meshopt_compression:'meshopt',KHR_texture_basisu:'KTX2'};

function readMeasured(bytes,type) {
  try {
    const document=readModelDocument(bytes,type);
    return {document,measurements:measureModelDocument(document,bytes.byteLength)};
  } catch (error) {
    if (!(error instanceof ModelIntakeError)) throw error;
    const codec=blockedCodecs[error.extension];
    if (codec) throw new Error(`This model uses ${codec} compression. Export a single GLB with Draco, meshopt and KTX2 turned off and PNG or JPEG textures embedded.`,{cause:error});
    throw new Error(preparationReasons[error.message]??preparationReasons.BAD_MODEL,{cause:error});
  }
}

async function loadSimplifier() {
  try {
    const {MeshoptSimplifier}=await import('../vendor/meshoptimizer/meshopt_simplifier.module.js');
    if (!MeshoptSimplifier.supported) return null;
    await MeshoptSimplifier.ready;
    return MeshoptSimplifier;
  } catch {
    return null;
  }
}

function modelByteName(original) {
  const name=(typeof original.name==='string' ? original.name : 'model').replace(/\.(glb|gltf)$/i,'');
  return `${name || 'model'}.glb`;
}

export async function prepareModelFile(file,contentType) {
  if ((contentType!==MODEL_GLB && contentType!==MODEL_GLTF) || !file?.size) throw new Error(preparationReasons.BAD_MODEL);
  if (file.size>MAX_PREP_INPUT_BYTES) throw new Error('The original model is over 32 MiB. Export a smaller file so the Atlas can prepare it safely.');
  const original=new Uint8Array(await file.arrayBuffer());
  const {document:{json,binary},measurements:before}=readMeasured(original,contentType);
  const storage=modelStorage(json,binary);
  const geometry=inspectGeometry(json,storage);
  const opaque=(json.extensionsUsed??[]).some(extension=>!knownExtensions.has(extension));
  const changes=[], notes=[];

  let output=original, after=before;
  if (geometry.dynamic || opaque) {
    floorModel(json,geometry,false);
    notes.push(geometry.dynamic
      ? 'Kept animation, deformation or instancing as authored. Export a static model to set its floor placement point and simplify its geometry.'
      : 'Kept the geometry and placement point as authored because the model uses an extension the Atlas cannot safely edit.');
  }

  let rewrites=0, rebased=0;
  if (!geometry.dynamic && !opaque) {
    const estimatedTextures=before.textures.reduce((total,image)=>total+image.bytes,0);
    const sizeRatio=geometry.geometryBytes<SMALL_GEOMETRY_BYTES || before.fileBytes<=MODEL_PREFERRED_BYTES ? 1
      : Math.max(0,MODEL_PREFERRED_BYTES-estimatedTextures)/geometry.geometryBytes;
    const targetRatio=Math.max(SIMPLIFICATION_MIN_FRACTION,Math.min(1,MODEL_PREFERRED_TRIANGLES/before.triangleCount,sizeRatio));
    const simplifier=targetRatio<1 ? await loadSimplifier() : null;
    if (targetRatio<1 && !simplifier) notes.push('This browser could not simplify the model. Its geometry was kept as authored.');
    const optimized=optimizeGeometry(geometry,storage,targetRatio,simplifier);
    rewrites=optimized.rewrites;
    rebased=floorModel(json,rewrites ? inspectGeometry(json,storage) : geometry,true);
    if (optimized.weldedVertices) changes.push(`Welded ${numbers.format(optimized.weldedVertices)} duplicate vertices.`);
    if (rebased) changes.push('Moved the placement point to the centre of the model’s floor.');
  }

  // Packing removes unused binary views and moves embedded data URLs into the
  // binary chunk. Well-formed GLBs with no repair can keep their original bytes.
  if (contentType===MODEL_GLTF || !opaque || rewrites || rebased) {
    const packed=packModel(json,storage,!opaque);
    if (contentType===MODEL_GLTF || rewrites || rebased || packed.length<original.length) {
      output=packed;
      after=readMeasured(output,MODEL_GLB).measurements;
      if (contentType===MODEL_GLTF || !changes.length && after.triangleCount===before.triangleCount) {
        changes.push('Packed the model and its embedded textures into a GLB.');
      }
    }
  }

  if (after.fileBytes>MODEL_HARD_BYTES) {
    throw new Error('The prepared model is still over the 16 MiB upload limit. Export smaller textures or fewer triangles. The Atlas kept the model’s shape within its repair limit.');
  }
  if (after.triangleCount<before.triangleCount) {
    changes.push(`Simplified the model from ${numbers.format(before.triangleCount)} to ${numbers.format(after.triangleCount)} triangles.`);
  }
  if (after.triangleCount>MODEL_PREFERRED_TRIANGLES) notes.push('The model is still above the preferred 75,000 triangles. More reduction would need a different export or exceed the repair limit.');
  if (after.fileBytes>MODEL_PREFERRED_BYTES) notes.push('The model is still above the preferred 4 MiB. The Atlas kept the embedded textures at their original resolution.');
  const upload=new File([output],modelByteName(file),{type:MODEL_GLB,lastModified:file.lastModified??0});
  return {file:upload,contentType:MODEL_GLB,before,after,changes,notes};
}

export async function prepareModelUpload(file,contentType,{signal}={}) {
  signal?.throwIfAborted();
  if (typeof window==='undefined' || typeof Worker!=='function') return prepareModelFile(file,contentType);
  return new Promise((resolve,reject)=>{
    const worker=new Worker(new URL('./model-prep-worker.js',import.meta.url),{type:'module'});
    const close=()=>{
      worker.terminate();
      signal?.removeEventListener('abort',abort);
    };
    const abort=()=>{ close(); reject(signal.reason); };
    worker.onmessage=({data})=>{
      close();
      if (data.error) reject(new Error(data.error));
      else resolve(data.preparation);
    };
    worker.onerror=()=>{ close(); reject(new Error('The model could not be prepared in this browser. Try again.')); };
    signal?.addEventListener('abort',abort,{once:true});
    try { worker.postMessage({file,contentType}); }
    catch (error) { close(); reject(error); }
  });
}
