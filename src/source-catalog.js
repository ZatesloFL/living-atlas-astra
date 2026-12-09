import { registerProjection } from './build-projection.js';
import { BUILDER_PIECES, isHostedSourceKind, makeBuilderPiece, validateBuilderPiece } from './builder-pieces.js';
import { ConnectedSources, connectedSources, layoutSourcePlacements, mockGalleryOrganization } from './connected-sources.js';
import { contentStore } from './content.js';
import { ROOMS } from './data.js';
import { permission, personId } from './permissions.js';
import { configureSourceMedia, isUploadSource, sourceStateMessage, sourceVisible, videoReference } from './source-media.js';
import { suggestFileTitle } from './template-pieces.js';
import { currentUploadHolder, uploadClient } from './source-session.js';
import { requireLocalSources, sourceContext } from './source-context.js';
import { scores } from './scores.js';
import { isModelMime } from './model-intake.js';

export const GALLERY_PLACE = 'source-gallery';
const GALLERY_OWNER = 'simulated-gallery-owner';
const gallerySeed = {placeId:GALLERY_PLACE, owner:GALLERY_OWNER};
const publicGallery = new ConnectedSources({storage:null});
const publicGallerySource = publicGallery.ensureGallery(gallerySeed);
const uploadInventory = new Map();
const refreshing = new Set();
const hostedSourceListeners = new Set();
let inventoryScope;
let localGalleryScope;

function badge(source) {
  return {
    sourceId: source.sourceId ?? source.id, label: source.label,
    syncedAt: source.syncedAt ?? source.lastSync ?? null,
    rights: source.rights ?? source.rightsDefault,
    visibility: source.visibility ?? source.scope?.visibility,
    syncMode: source.syncMode ?? source.mode, status: source.status ?? 'ready',
    simulated: !!source.simulated
  };
}

function withSourceBadge(block) {
  return {...block, sourceBadge: badge(block.source)};
}

export function installGallery() {
  if (ROOMS[GALLERY_PLACE]) return GALLERY_PLACE;
  const source = publicGallerySource;
  const {blocks, mapping} = publicGallery.view(source.id);
  const fields = {
    title: mockGalleryOrganization.name,
    district: 'history',
    author: mockGalleryOrganization,
    organizationBadge: mockGalleryOrganization.organizationBadge,
    visibility: 'public',
    permissions: {style: 'open', substance: 'none', embed: 'approved'},
    styleControl: 'open',
    content: scores(),
    substance: {summary: 'A simulated collection. Source metadata supplies the plinths and rights for each Thing.'},
    sources: [source],
    sourceBadge: badge(source),
    mapping: mapping.id ?? source.id + '/mapping',
    blocks: blocks.map(block => ({...withSourceBadge(block), projectedSource: true}))
  };
  // The gallery is source catalog data. Arrival and discovery keep their own seeds.
  const pathId = 'source-gallery-square';
  const projection = {
    schemaVersion: 2, rootPlaceId: GALLERY_PLACE,
    rooms: [{
      placeId: GALLERY_PLACE, parentPlaceId: null, pathIds: [pathId], pieces: [], behaviors: [],
      layout: {
        kind: 'courtyard', model: 'none', scene: GALLERY_PLACE, slot: [0, 0], approach: [0, 6],
        sign: [mockGalleryOrganization.name, 'VERIFIED ORGANIZATION · SIMULATION', [0, 2, -8]]
      }
    }]
  };
  registerProjection({projection, changes: [
    {op: 'create', kind: 'Place', ref: {placeId: GALLERY_PLACE}, fields},
    {op: 'create', kind: 'Path', ref: {pathId}, fields: {
      from: GALLERY_PLACE, to: ROOMS.square.id, type: 'door', position: [5, 2], before: [4, 2], axis: 'x', contextPriority: -1
    }}
  ]}, {ownerId: GALLERY_OWNER});
  return GALLERY_PLACE;
}

function readsOwnedSources(room, lens) {
  return !!room?.ownerId && !!lens && room.ownerId === personId(lens) && !lens.isAgent;
}
const ownedRoom = (room, lens) => readsOwnedSources(room, lens) && !lens.preview;
const uploadType = item => {
  const kind = item?.contentType?.split('/')[0];
  return kind === 'model' && !isModelMime(item.contentType) ? null : kind;
};
const projectedUpload = item => ['image','model','text'].includes(uploadType(item)) && !!item.declarationReceiptId;
const uploadedThing = item => !!item.declarationReceiptId && ['published', 'deleting', 'deleted'].includes(item.state);
const fixtureForItem = {image:'hosted-photo', model:'hosted-model',text:'hosted-page'};

function uploadBlock(item, room) {
  const kind = uploadType(item);
  const id = item.sourceId;
  const state = item.state === 'deleted' || item.state === 'deleting' ? 'deleted' : 'ready';
  const content = item.scores;
  const type = ['image','audio','model'].includes(kind) ? kind : 'text';
  const title=suggestFileTitle(item.filename);
  return {
    id, type, importance: 'core',
    ...(state === 'ready' ? {title,body:title} : {}), content, ownerId: room.ownerId, author: room.author, styleControl: 'fixed',
    recordVersionId: item.sha256,
    standing: {
      declarationRef: { versionId: item.sha256, receiptRef: item.declarationReceiptId },
      measurementRecordsRef: null, declarationRecordReadingRef: null
    },
    state,
    source: {
      sourceId: id, itemId: item.id, placeId: room.id, kind: 'upload', label: 'Atlas Storage', url: null,
      owner: room.ownerId, visibility: 'private', rights: 'Owner-supplied copy · owner access',
      syncMode: 'snapshot', mode: 'snapshot', uploadedAt: item.uploadedAt, syncedAt: item.uploadedAt,
      status: state, sha256: item.sha256, snapshotReceiptRef: item.snapshotReceiptId
    },
    sourceMedia: {kind:type, ...(state==='ready'?{originalFilename:item.filename}:{}),
      ...(type === 'model' && state === 'ready' ? {modelMeasurements:item.modelMeasurements} : {})}
  };
}

function localInventoryScope(lens) {
  const scope = requireLocalSources(lens);
  if (inventoryScope !== scope) {
    inventoryScope = scope;
    scope.addEventListener('abort', () => {
      uploadInventory.clear();
      refreshing.clear();
      inventoryScope = undefined;
    }, {once:true});
  }
  return scope;
}

export function recordUploadInventory(items, lens) {
  if (sourceContext(lens).state !== 'available' || !Array.isArray(items) || !lens || !personId(lens) || lens.preview || lens.isAgent) return;
  localInventoryScope(lens);
  const actor = personId(lens);
  const previous = new Map((uploadInventory.get(actor) ?? []).map(item => [item.id, item]));
  const next = structuredClone(items);
  const incoming = new Map(next.map(item => [item.id, item]));
  const changed = new Set();
  for (const id of new Set([...previous.keys(), ...incoming.keys()])) {
    const before = previous.get(id), after = incoming.get(id);
    if ((!projectedUpload(before) && !projectedUpload(after)) || JSON.stringify(before)===JSON.stringify(after)) continue;
    if (before?.placeId) changed.add(before.placeId);
    if (after?.placeId) changed.add(after.placeId);
  }
  uploadInventory.set(actor, next);
  for (const [key, room] of Object.entries(ROOMS)) {
    if (!ownedRoom(room, lens)) continue;
    contentStore.emit(key);
    if (changed.has(room.id)) {
      for (const listener of hostedSourceListeners) listener(key);
    }
  }
}

export function subscribeHostedSourceChanges(listener) {
  hostedSourceListeners.add(listener);
  return () => hostedSourceListeners.delete(listener);
}

function refreshUploads(lens) {
  const actor = personId(lens);
  if (refreshing.has(actor) || uploadInventory.has(actor) || !currentUploadHolder()) return;
  const scope = localInventoryScope(lens);
  refreshing.add(actor);
  void uploadClient.list().then(result => {
    if (!scope.aborted) recordUploadInventory(result.items, lens);
  }).catch(() => {
    // The Sources panel retries explicit inventory requests and reports failures.
    if (!scope.aborted && !uploadInventory.has(actor)) uploadInventory.set(actor, []);
  }).finally(() => { if (!scope.aborted) refreshing.delete(actor); });
}

function availableSources(room, lens) {
  const actorId = personId(lens);
  const {signal} = sourceContext(lens);
  if (room.id === GALLERY_PLACE && localGalleryScope !== signal) {
    connectedSources.ensureGallery(gallerySeed);
    localGalleryScope = signal;
  }
  const views = connectedSources.list(room.id, {actorId}).map(source => connectedSources.view(source.id, {actorId})).filter(Boolean);
  if (ownedRoom(room, lens)) refreshUploads(lens);
  const uploads = readsOwnedSources(room, lens) ? (uploadInventory.get(actorId) ?? []).filter(item =>
    item.placeId === room.id && uploadedThing(item)) : [];
  const uploadedBlocks = uploads.map(item => withSourceBadge(uploadBlock(item, room)));
  const blocks = [...views.flatMap(view => view.blocks.map(withSourceBadge)), ...uploadedBlocks];
  return {views, uploadedBlocks, blocks};
}

function sourceMatchesKind(block, kind) {
  if (!block?.source) return false;
  if (kind === 'hosted-video') return block.type==='video' && block.source.kind==='public-api' && !!videoReference(block.sourceMedia?.url);
  return fixtureForItem[block.type] === kind && isUploadSource(block.source);
}

/** A placement refers to the current source Thing. Its draft block is a marker, never a media copy. */
export function makeSourcePiece(room, lens, {kind,sourceId,itemId} = {}, {id,position,yaw,scale} = {}) {
  requireLocalSources(lens);
  if (!room || !ownedRoom(room,lens) || !['upload','video'].includes(kind) ||
    typeof sourceId!=='string' || kind==='upload' && typeof itemId!=='string') {
    throw new Error('Choose a published source Thing in your Place.');
  }
  const source = availableSources(room,lens).blocks.find(block => block.source?.sourceId===sourceId &&
    (itemId===undefined || block.source.itemId===itemId) &&
    (kind==='upload'?isUploadSource(block.source)&&!!fixtureForItem[block.type]:sourceMatchesKind(block,'hosted-video')) &&
    block.state==='ready' && !sourceStateMessage(block) && sourceVisible(block,room,lens));
  if (!source) throw new Error('That source Thing is unavailable.');
  const fixture = kind==='upload'?fixtureForItem[source.type]:'hosted-video';
  const piece = makeBuilderPiece(fixture,{placeId:room.id,thingId:source.id,id,position,yaw,scale});
  const {label,blockType} = BUILDER_PIECES[fixture];
  piece.block = {id:piece.id,type:blockType,title:label,body:label,importance:'core',content:scores(),sources:[],backing_ref:null};
  validateBuilderPiece(piece,{placeId:room.id});
  return piece;
}

export function placedModelSource(room,lens,piece) {
  if (sourceContext(lens).state !== 'available' || piece?.kind!=='hosted-model' || !ownedRoom(room,lens) || piece.ref?.placeId!==room.id) return null;
  const item = (uploadInventory.get(personId(lens)) ?? []).find(item => item.placeId===room.id &&
    item.sourceId===piece.ref.thingId && uploadType(item)==='model' && item.state==='published' && uploadedThing(item));
  const block = item && uploadBlock(item,room);
  return block && sourceVisible(block,room,lens) ? block : null;
}

export function editableModelMaterials(block) {
  const slots = block?.sourceMedia?.modelMeasurements?.editableMaterials;
  return Array.isArray(slots) ? slots : [];
}

function missingPlacedSource(room, lens, piece, visibility = 'private') {
  const snapshot = piece.kind!=='hosted-video';
  const type = BUILDER_PIECES[piece.kind].blockType;
  const label = {image:'Photo source', video:'Video source', model:'3D model source'}[type];
  const state = snapshot && !uploadInventory.has(personId(lens)) && currentUploadHolder()?'pending':'unavailable';
  return withSourceBadge({id:piece.ref.thingId,type,title:label,importance:'core',
    content:scores(),styleControl:'fixed',state,source:{sourceId:piece.ref.thingId,owner:room.ownerId,
      visibility,label,syncMode:snapshot?'snapshot':'live',status:state,rights:'Unavailable'}});
}

export function uniqueHostedModelPieces(pieces) {
  const modelPieces=new Map();
  for(const piece of pieces) {
    if(piece.kind==='hosted-model'&&piece.ref?.thingId)modelPieces.set(piece.ref.thingId,piece);
  }
  return [...modelPieces.values()];
}

function deviceSource(source) {
  return isUploadSource(source) || !!source?.simulated || ['drive','collection-db','public-api'].includes(source?.kind);
}

function withoutDeviceSources(room, context) {
  const gallery = room.id === GALLERY_PLACE ? publicGallery.view(publicGallerySource.id) : null;
  const hosted = (room.kitPieces ?? []).filter(piece => isHostedSourceKind(piece.kind));
  const deviceBlocks = new Set(hosted.flatMap(piece => [piece.id,piece.ref?.thingId]));
  return {
    ...room,
    blocks:[...(room.blocks ?? []).filter(block => !block.projectedSource && !deviceBlocks.has(block.id) &&
      !deviceSource(block.source) && block.source?.visibility !== 'private'), ...(gallery?.blocks.map(withSourceBadge) ?? [])],
    ...(room.kitPieces ? {kitPieces:room.kitPieces.filter(piece => !isHostedSourceKind(piece.kind))} : {}),
    ...(room.builderFixtures ? {builderFixtures:room.builderFixtures.filter(fixture => !isHostedSourceKind(fixture.kind))} : {}),
    sources:[...(room.sources ?? []).filter(source => !deviceSource(source) && source.scope?.visibility !== 'private'),
      ...(gallery ? [gallery.source] : [])],
    sourceBadge:gallery ? badge(gallery.source) : undefined,
    mapping:gallery?.mapping?.id ?? null,
    sourcePlacements:layoutSourcePlacements(gallery?.placements ?? []),
    sourceAvailability:{mode:context.mode, state:context.state, message:context.message}
  };
}

/** Projects the current source and Lens into read/scene blocks without persisting the resolution. */
export function resolvePlacedSources(room, lens, sourceBlocks) {
  if (!room || !lens || !permission(room,lens).canLook) return {blocks:[],builderFixtures:[]};
  const context = sourceContext(lens);
  if (context.state !== 'available') {
    const {blocks,builderFixtures} = withoutDeviceSources(room,context);
    return {blocks,builderFixtures};
  }
  sourceBlocks ??= availableSources(room,lens).blocks;
  const pieces = (room.kitPieces ?? []).filter(piece => isHostedSourceKind(piece.kind));
  const placed = new Map(pieces.map(piece => [piece.id,piece]));
  const candidates=(room.builderFixtures??[]).filter(fixture=>fixture.kind==='hosted-model').map(fixture=>placed.get(fixture.id))
    .filter(piece=>piece?.kind==='hosted-model'&&piece.ref?.placeId===room.id);
  // Older saved duplicates kept the same snapshot reference in two fixtures.
  // Use the last placement without rewriting the earlier publication records.
  const visibleModels=new Set(uniqueHostedModelPieces(candidates).map(piece=>piece.id));
  const origins = new Map(sourceBlocks.map(block => [block.id,block]));
  const blocks = new Map(origins);
  const fixtures = (room.builderFixtures ?? []).flatMap(fixture => {
    if (!isHostedSourceKind(fixture.kind)) return [fixture];
    const piece = placed.get(fixture.id);
    if (!piece?.ref || piece.ref.placeId!==room.id || piece.kind!==fixture.kind) return [];
    if (piece.kind==='hosted-model'&&!visibleModels.has(piece.id)) return [];
    const origin = origins.get(piece.ref.thingId);
    if (origin && (!sourceMatchesKind(origin,piece.kind) || !sourceVisible(origin,room,lens))) return [];
    if (!origin) {
      const former = piece.kind === 'hosted-video'
        ? connectedSources.videoPlacementState(room.id,piece.ref.thingId,{actorId:personId(lens)}) : null;
      const publiclyUnavailable = former === 'unavailable-public';
      if (former === 'excluded' || (!publiclyUnavailable && !readsOwnedSources(room,lens))) return [];
      if (!blocks.has(piece.ref.thingId)) {
        blocks.set(piece.ref.thingId,missingPlacedSource(room,lens,piece,publiclyUnavailable?'public':'private'));
      }
    }
    return [{...fixture,block:piece.ref.thingId}];
  });
  return {blocks:[...(room.blocks ?? []).filter(block => !block.projectedSource && !placed.has(block.id) && !blocks.has(block.id)),...blocks.values()],
    ...(room.builderFixtures?{builderFixtures:fixtures}:{})};
}

export function sourcedRoom(room, lens) {
  if (!room || !permission(room, lens).canLook) return room;
  const context = sourceContext(lens);
  if (context.state !== 'available') return withoutDeviceSources(room,context);
  const {views,uploadedBlocks,blocks} = availableSources(room,lens);
  if (!views.length && !uploadedBlocks.length && !room.kitPieces?.some(piece => isHostedSourceKind(piece.kind)) &&
    !room.blocks?.some(block => block.projectedSource)) return room;

  // Adapters contribute ordered candidates. Place them together so each source
  // occupies a different run of slots without moving the room's authored kit.
  const sourcePlacements = layoutSourcePlacements(views.flatMap(view => view.placements));

  return {
    ...room, ...resolvePlacedSources(room,lens,blocks),
    sources: [...(room.sources ?? []).filter(source => !views.some(view => view.source.id === source.id)),
      ...views.map(view => view.source), ...uploadedBlocks.map(block => ({
        id: block.source.sourceId, owner: room.ownerId, kind: 'upload', connector: 'atlas-storage',
        scope: {visibility: 'private'}, syncMode: 'snapshot', rightsDefault: block.source.rights,
        status: block.source.status, lastSync: block.source.syncedAt
      }))],
    mapping: views.find(view => view.mapping?.id)?.mapping.id ?? room.mapping,
    sourcePlacements
  };
}

configureSourceMedia({
  fetchBytes: ({itemId,variant,signal}) => uploadClient.media(itemId, variant, {signal}),
  recordEgress: ({sourceId,itemId,bytes,actorId}) => sourceContext().mode === 'local' &&
    connectedSources.markServed(sourceId, itemId, bytes, {actorId})
});
