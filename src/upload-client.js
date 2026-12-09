import {isModelMime} from './model-intake.js';
import {prepareModelUpload} from './model-prep.js';

const MAX_ORIGINAL = 16 * 1024 * 1024;
const MAX_PREVIEW = 512 * 1024;
const PREVIEW_EDGE = 640;
const HOLDER = /^[a-f0-9]{64}$/i;
const contentTypes = new Map([
  ['image/jpeg', 'image/jpeg'], ['image/png', 'image/png'], ['image/webp', 'image/webp'],
  ['text/plain', 'text/plain'], ['text/markdown', 'text/plain'], ['text/csv', 'text/plain'],
  ['audio/mpeg', 'audio/mpeg'], ['audio/wav', 'audio/wav'], ['audio/x-wav', 'audio/wav'],
  ['audio/flac', 'audio/flac'], ['audio/x-flac', 'audio/flac'],
  ['audio/ogg', 'audio/ogg'], ['audio/aac', 'audio/aac'], ['audio/mp4', 'audio/mp4'],
  ['audio/m4a', 'audio/mp4'], ['audio/x-m4a', 'audio/mp4'], ['audio/opus', 'audio/ogg'],
  ['model/gltf-binary','model/gltf-binary'], ['model/gltf+json','model/gltf+json'],
]);
const extensions = new Map([
  ['jpeg','image/jpeg'], ['jpg','image/jpeg'], ['png','image/png'], ['webp','image/webp'],
  ['txt','text/plain'], ['md','text/plain'], ['csv','text/plain'],
  ['mp3','audio/mpeg'], ['wav','audio/wav'], ['flac','audio/flac'], ['ogg','audio/ogg'],
  ['opus','audio/ogg'], ['aac','audio/aac'], ['m4a','audio/mp4'],
  ['glb','model/gltf-binary'], ['gltf','model/gltf+json'],
]);

export const uploadAccept = '.jpg,.jpeg,.png,.webp,.txt,.md,.csv,.mp3,.wav,.flac,.ogg,.opus,.aac,.m4a,.glb,.gltf';
export const uploadLimitLabel = '16 MiB';

const messages = {
  UNAUTHORIZED: 'This browser’s dev upload access is unavailable.',
  ORIGIN_DENIED: 'Hosted uploads are unavailable from this page.',
  ALLOTMENT_EXCEEDED: 'This file and its preview would exceed your upload allotment.',
  BAD_MEDIA: 'Choose a supported photo, text, audio or 3D model file.',
  BAD_MODEL: 'The 3D model could not be read as glTF 2.0. Check the export and try again.',
  MODEL_EXTERNAL_RESOURCES: 'Export one GLB with its textures and buffers embedded, or choose a self-contained glTF file.',
  MODEL_UNSUPPORTED_EXTENSION: 'This model needs a glTF extension the Atlas cannot load. Try a core glTF 2.0 export with embedded textures.',
  MODEL_TEXTURE_MEMORY: 'These textures need too much memory to open safely. Export smaller textures and try again.',
  MODEL_GEOMETRY_MEMORY: 'This geometry needs too much memory to open safely. Reduce the model geometry and export again.',
  BAD_REQUEST: 'The upload details are invalid. Review the file and try again.',
  NOT_FOUND: 'This upload is unavailable.',
  UPLOAD_NOT_FOUND: 'This upload is unavailable.',
  MEDIA_UNAVAILABLE: 'This file is unavailable.',
  PREVIEW_UNAVAILABLE: 'A sized preview is unavailable for this file.',
  IMAGE_PREVIEW_REQUIRED: 'This photo needs a sized preview. Re-select the file and try again.',
  PAYLOAD_TOO_LARGE: 'The file exceeds the size limit for a single upload.',
  SIZE_MISMATCH: 'The upload was incomplete. Retry the selected file.',
  TRANSFER_PENDING: 'The transfer is still being checked. Refresh storage usage before retrying.',
  UPLOAD_CONFLICT: 'A saved upload already uses this request. Refresh storage usage.',
  UPLOAD_STATE_CONFLICT: 'The state of this upload changed. Refresh storage usage and try again.',
  VIDEO_REFERENCE_REQUIRED: 'Add a YouTube or Vimeo reference for video.',
  PHOTO_ASSESSMENT_REQUIRED: 'Request a live image assessment before confirming this photo.',
  PHOTO_ASSESSMENT_MISMATCH: 'The assessment Receipt does not match this photo. Request its live assessment again.',
  AUDIO_ASSESSMENT_UNAVAILABLE: 'Audio transcription is unavailable. This audio copy stays unpublished.',
  AUDIO_ASSESSMENT_REQUIRED: 'Request a live transcript assessment before confirming the audio.',
  AUDIO_ASSESSMENT_MISMATCH: 'The assessment Receipts do not match this audio. Request its live assessment again.',
};

export function directUploadType(file) {
  const mime = String(file?.type ?? '').split(';')[0].toLowerCase();
  const extension = String(file?.name ?? '').split('.').at(-1).toLowerCase();
  if (extension==='gltf' && ['application/json','text/plain'].includes(mime)) return extensions.get(extension);
  return contentTypes.get(mime) ?? ((!mime || mime === 'application/octet-stream') ? extensions.get(extension) : null) ?? null;
}

export async function imagePreview(file) {
  const image = await createImageBitmap(file);
  try {
    const scale = Math.min(1, PREVIEW_EDGE / Math.max(image.width, image.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('The browser could not create an image preview.');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.8, 0.65, 0.5]) {
      const preview = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
      if (preview?.type === 'image/jpeg' && preview.size > 0 && preview.size <= MAX_PREVIEW) return preview;
    }
    throw new Error('The browser could not create a small preview for this photo.');
  } finally {
    image.close();
  }
}

async function prepareModel(file, type, signal) {
  try {
    return await prepareModelUpload(file, type, {signal});
  } catch (error) {
    signal?.throwIfAborted();
    throw Object.assign(new Error(error?.message || 'The Atlas could not prepare this model.', {cause:error}), {code:'MODEL_PREPARATION_FAILED'});
  }
}

export class UploadClient {
  constructor({endpoint, getHolder, fetch: fetchImpl = (...args) => globalThis.fetch(...args), preview = imagePreview, enabled = () => true, scope} = {}) {
    this.endpoint = endpoint?.replace(/\/+$/, '');
    this.getHolder = getHolder;
    this.fetch = fetchImpl;
    this.preview = preview;
    this.enabled = enabled;
    this.scope = scope;
  }

  available() {
    return !!this.endpoint && typeof this.getHolder === 'function' && this.enabled();
  }

  async request(action, body, {signal, contentType = 'application/json', headers = {}, binary = false} = {}) {
    const scope = this.scope?.();
    if (!this.available()) throw new Error('Hosted uploads are unavailable in this session.');
    signal ??= AbortSignal.timeout(action === 'upload' ? 90000 : 30000);
    if (scope) signal = AbortSignal.any([signal, scope]);
    signal.throwIfAborted();
    const holder = await this.getHolder({signal});
    signal.throwIfAborted();
    if (!HOLDER.test(holder ?? '')) throw new Error(messages.UNAUTHORIZED);
    const response = await this.fetch(this.endpoint + '/' + action, {
      method: 'POST', signal,
      cache: 'no-store', credentials: 'omit', redirect: 'error',
      headers: {...headers, 'Content-Type': contentType, Authorization: 'Bearer ' + holder},
      body: contentType === 'application/json' ? JSON.stringify(body) : body,
    });
    signal.throwIfAborted();
    if (!response.ok) {
      const payload = await response.json().catch(() => null);
      signal.throwIfAborted();
      const code = typeof payload?.code === 'string' ? payload.code : '';
      const message = messages[code] ?? (response.status === 413
        ? 'The file exceeds the size limit for a single upload.'
        : 'The hosted upload request could not be completed.');
      throw Object.assign(new Error(message), {status: response.status, code});
    }
    const result = await (binary ? response.blob() : response.json());
    signal.throwIfAborted();
    return result;
  }

  list(options) {
    return this.request('list', {}, options);
  }

  async upload({placeId, file, id = crypto.randomUUID()}, {signal} = {}) {
    const scope = this.scope?.();
    const preparationSignal = scope && signal ? AbortSignal.any([scope, signal]) : scope ?? signal;
    let type = directUploadType(file);
    if (!type) throw new Error('Choose a photo, text, audio, GLB or self-contained glTF file. Add video by link.');
    const model = isModelMime(type);
    if (!Number.isSafeInteger(file.size) || file.size < 1 || (!model && file.size > MAX_ORIGINAL)) {
      throw new Error('Choose a non-empty file of ' + uploadLimitLabel + ' or less.');
    }
    preparationSignal?.throwIfAborted();
    const preparation = model ? await prepareModel(file, type, preparationSignal) : null;
    const stored = preparation?.file ?? file;
    type = preparation?.contentType ?? type;
    if (preparation && (stored.size < 1 || stored.size > MAX_ORIGINAL)) {
      throw Object.assign(new Error('The prepared model exceeds the 16 MiB upload limit.'), {code:'MODEL_PREPARATION_FAILED'});
    }
    const preparedSha256 = preparation && [...new Uint8Array(await crypto.subtle.digest('SHA-256', await stored.arrayBuffer()))]
      .map(byte=>byte.toString(16).padStart(2,'0')).join('');
    const preview = type.startsWith('image/') ? await this.preview(file) : null;
    if (type.startsWith('image/') && (!preview || preview.type !== 'image/jpeg' || !preview.size || preview.size > MAX_PREVIEW)) {
      throw new Error('The photo preview exceeds the supported size.');
    }
    const metadata = {id, placeId, filename: file.name, originalBytes: stored.size, previewBytes: preview?.size ?? 0};
    preparationSignal?.throwIfAborted();
    const response = await this.request('upload', new Blob(preview ? [stored, preview] : [stored], {type}), {
      signal, contentType: type, headers: {'X-Atlas-Upload': encodeURIComponent(JSON.stringify(metadata))},
    });
    if (!preparation || response?.item?.id !== id || response.item.placeId !== placeId || response.item.contentType !== type ||
        response.item.sha256 !== preparedSha256 || response.item.originalBytes !== stored.size) return response;
    const {before, changes, notes} = preparation;
    return {...response, modelPreparation:{before, changes, notes, sha256:preparedSha256}};
  }

  publish(id, scores, {proposalReceiptId,...options} = {}) {
    return this.request('publish', {id, scores, ...(proposalReceiptId?{proposalReceiptId}:{})}, options);
  }

  remove(id, options) {
    return this.request('delete', {id}, options);
  }

  media(id, variant = 'preview', options) {
    return this.request('media', {id, variant}, {...options, binary: true});
  }
}
