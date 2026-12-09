import {templateFoundation,templateLayout} from './template-draft.js';
import {resolveVisitorCascade} from './visitor-cascade.js';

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
export function resolveBuilderFixtures(room,blocks) {
  const fixtures = room.builderFixtures ?? [];
  if (!fixtures.length) return [];
  const nodes = builderFixtureCascadeNodes(room);
  // In the current world path, the caller has already gated the Place and
  // supplied the readable blocks. Cascade that decision through the anchors.
  const cascade = resolveVisitorCascade([{id:room.id},...nodes],{
    hard:node => node.id !== room.id && !readableBlock(blocks,node.ref.thingId),
    soft:() => false
  });
  const pieces = room.kitPieces ?? [];
  const authored = new Map(pieces.map(piece => [piece.id,piece]));
  const poses = templateFoundation(room) && new Map(templateLayout(room,pieces,{
    allows:piece => cascade.allows(fixtureId(room.id,piece.id))
  }).placements.map(pose => [pose.id,pose]));

  return fixtures.flatMap(piece => {
    if (!cascade.allows(fixtureId(room.id,piece.id))) return [];
    const record = authored.get(piece.id), pose = record?.anchor && poses?.get(piece.id);
    if (record?.anchor && !pose) return [];
    return [{piece,pose,block:readableBlock(blocks,piece.block),authored:record}];
  });
}
