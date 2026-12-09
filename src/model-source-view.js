import {MODEL_PREFERRED_BYTES as MODEL_SIZE_WARNING,MODEL_PREFERRED_TRIANGLES as MODEL_TRIANGLE_WARNING} from './model-intake.js';

export {MODEL_SIZE_WARNING,MODEL_TRIANGLE_WARNING};
export const MODEL_DECLARATION = 'owner-model';
export const modelDeclarationPrompt = 'Set both dials for what this model contains. The starting values are zero. Confirm your declaration when you are ready.';

export function formatSourceBytes(bytes) {
  if (!Number.isSafeInteger(bytes) || bytes < 0) return 'Unavailable';
  const units = [[1e9, 'GB'], [1e6, 'MB'], [1e3, 'kB']];
  const unit = units.find(([size]) => bytes >= size);
  return unit ? (bytes / unit[0]).toLocaleString(undefined, {maximumFractionDigits: 2}) + ' ' + unit[1] : bytes.toLocaleString() + ' B';
}

const count = value => Number.isSafeInteger(value) && value >= 0;

export function modelMeasurementsHTML(measured) {
  if (!measured || ![measured.fileBytes,measured.triangleCount,measured.textureCount,measured.meshNodeCount,measured.meshInstances,measured.meshCount].every(count)) {
    return '<p class="source-caption" data-model-measurements>Model measurements unavailable.</p>';
  }
  const {fileBytes,triangleCount,textureCount,meshNodeCount,meshInstances,meshCount} = measured;
  const meshWords = `${meshNodeCount} mesh ${meshNodeCount===1?'node':'nodes with separate parts'} · ${meshCount} mesh ${meshCount===1?'definition':'definitions'}${meshInstances!==meshNodeCount?` · ${meshInstances} drawn instances`:''}`;
  const warnings = [];
  if (fileBytes > MODEL_SIZE_WARNING) warnings.push('over 4 MiB');
  if (triangleCount > MODEL_TRIANGLE_WARNING) warnings.push('over 75,000 scene triangles');
  const textures = Array.isArray(measured.textures) ? measured.textures : [];
  return `<div data-model-measurements>
    <p>${formatSourceBytes(fileBytes)} · ${triangleCount.toLocaleString()} ${triangleCount===1?'triangle':'triangles'} · ${textureCount} ${textureCount===1?'texture':'textures'}</p>
    <p>${meshWords}</p>
    ${textures.length ? `<details class="source-details"><summary>Texture sizes</summary><ul>${textures.map(texture=>{
      const pixels = count(texture?.width)&&count(texture?.height)?`${texture.width} × ${texture.height} px`:'Pixel size unavailable';
      return `<li>${pixels} · ${formatSourceBytes(texture?.bytes)} encoded</li>`;
    }).join('')}</ul></details>` : ''}
    ${warnings.length ? `<p class="source-caption" data-model-performance-warning>Phone performance warning · ${warnings.join(' and ')}.</p>` : ''}
  </div>`;
}
