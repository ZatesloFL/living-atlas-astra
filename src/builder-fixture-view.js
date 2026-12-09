import {templateFoundation,templateLayout} from './template-draft.js';
import {resolveVisitorCascade,VISITOR_CASCADE_VERSION} from './visitor-cascade.js';

const fixtureId = (placeId,pieceId) => `${placeId}#builder:${pieceId}`;

/** Supply the Place and its enclosing Place nodes in the same cascade graph. */
export function builderFixtureCascadeNodes(room) {
  const anchors = new Map((room.kitPieces ?? []).map(piece => [piece.id,piece.anchor]));
  return (room.builderFixtures ?? []).map(piece => {
    const anchor = anchors.get(piece.id);
    const parents = [room.id];
    if (anchor?.posture === 'surface') parents.push(fixtureId(room.id,anchor.hostId));
    return {id:fixtureId(room.id,piece.id),parents,pieceId:piece.id,ref:{placeId:room.id,thingId:piece.block}};
  });
}

function readableBlock(blocks,thingId) {
  const block = blocks.get(thingId);
  return block?.filtered ? undefined : block;
}

/** Resolve one view of the authored anchors for preview and drawing. */
export function resolveBuilderFixtures(room,blocks,{cascade}={}) {
  const fixtures = room.builderFixtures ?? [];
  if (!fixtures.length) return [];
  const nodes = builderFixtureCascadeNodes(room);
  // In the current world path, the caller has already gated the Place and
  // supplied the readable blocks. Cascade that decision through the anchors.
  cascade ??= resolveVisitorCascade([{id:room.id},...nodes],{
    hard:node => node.id !== room.id && !readableBlock(blocks,node.ref.thingId),
    soft:() => false
  });
  const byPiece = typeof cascade.pieceAllows === 'function' && typeof cascade.pieceState === 'function';
  if (!byPiece && cascade.version !== VISITOR_CASCADE_VERSION) throw new TypeError('Builder fixtures need visitor cascade v1.');
  const retained = new Map();
  for (const node of nodes) {
    // The policy adapter's block projection also applies Depth, Show and Trust.
    // It carries a neutral marker for each eligible frosted Thing.
    const allows = byPiece ? blocks.has(node.ref.thingId) && cascade.pieceAllows(node.pieceId) : cascade.allows(node.id);
    if (!allows) continue;
    const display = byPiece ? cascade.pieceState(node.pieceId) : cascade.state(node.id);
    const block = display.state === 'visible' ? readableBlock(blocks,node.ref.thingId) : undefined;
    if (block || display.state === 'frosted') retained.set(node.pieceId,{node,display,block});
  }
  const pieces = room.kitPieces ?? [];
  const authored = new Map(pieces.map(piece => [piece.id,piece]));
  const poses = templateFoundation(room) ? new Map(templateLayout(room,pieces,{
    allows:piece => retained.has(piece.id)
  }).placements.map(pose => [pose.id,pose])) : null;

  return fixtures.flatMap(piece => {
    const entry = retained.get(piece.id);
    if (!entry) return [];
    const record = authored.get(piece.id), pose = record?.anchor && poses?.get(piece.id);
    if (record?.anchor && !pose) return [];
    return [{...entry,piece,pose,authored:record}];
  });
}
