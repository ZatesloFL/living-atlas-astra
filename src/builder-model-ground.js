import {withBuilderRoom} from './build-projection.js';
import {hostedModelPlacement,modelPlacementBounds} from './builder-model-placement.js';
import {exhibitSpace} from './interior-kit.js';
import {itemStyle} from './item-style.js';
import {measureHostedModel} from './model-world.js';
import {placedModelSource,sourcedRoom} from './source-catalog.js';
import {sceneBounds} from './world-bounds.js';
import {World} from './world.js';

function boxBounds({min,max}) {
  return {minX:min.x,maxX:max.x,minY:min.y,maxY:max.y,minZ:min.z,maxZ:max.z};
}

function paddedPoint([x,z],padding) {
  return {minX:x-padding,maxX:x+padding,minZ:z-padding,maxZ:z+padding};
}

function colliderBounds({x,z,w,d,facing=0}) {
  const cos=Math.abs(Math.cos(facing)),sin=Math.abs(Math.sin(facing));
  const halfWidth=cos*w+sin*d,halfDepth=sin*w+cos*d;
  return {minX:x-halfWidth,maxX:x+halfWidth,minZ:z-halfDepth,maxZ:z+halfDepth};
}

function zoneBounds(zone) {
  return {minX:zone.x[0],maxX:zone.x[1],minZ:zone.z[0],maxZ:zone.z[1]};
}

function thresholdBounds({position,before=position}) {
  const [x,z]=position,[bx,bz]=before,padding=.8;
  return {minX:Math.min(x,bx)-padding,maxX:Math.max(x,bx)+padding,
    minZ:Math.min(z,bz)-padding,maxZ:Math.max(z,bz)+padding};
}

/** Take obstacles from the same owner draft scene used by Build. */
export async function modelPlacementGround(roomKey,room,lens) {
  const {interior}=room.layout,scene=interior?.scene??room.layout.scene;
  const layout=exhibitSpace(room,itemStyle(room,lens).scale);
  const projected=sourcedRoom(room,lens);
  const modelFixtures=projected.builderFixtures?.filter(fixture=>fixture.kind==='hosted-model')??[];
  const modelBlocks=new Set(modelFixtures.map(fixture=>fixture.block));
  const allowed=new Set(projected.blocks.filter(block=>!modelBlocks.has(block.id)).map(block=>block.id));
  const world=withBuilderRoom(roomKey,room,()=>new World(scene,lens,true,null,{
    roomKey,editing:true,structures:room.draftStructures,allowed,
  }));
  let obstacles,ground;
  try {
    const edges=[...world.edgeObjects,...(room.draftStructures??[]).map(({path})=>path)];
    const childEdge=edges.find(edge=>edge.to===roomKey&&edge.zone?.x&&edge.zone?.z);
    ground={...sceneBounds(scene,interior)};
    if (interior) ground.maxY=interior.height-.1;
    else if(childEdge) {
      const zone=zoneBounds(childEdge.zone);
      ground={minX:Math.max(ground.minX,zone.minX),maxX:Math.min(ground.maxX,zone.maxX),
        minZ:Math.max(ground.minZ,zone.minZ),maxZ:Math.min(ground.maxZ,zone.maxZ)};
    }
    obstacles=[...world.colliders.map(colliderBounds),...world.solids.map(boxBounds),
      ...[...world.subjectBounds].filter(([marker])=>marker.startsWith('exhibit:')).map(([,bounds])=>boxBounds(bounds)),
      ...edges.filter(edge=>edge.position&&edge.render!==false).map(thresholdBounds),
      ...edges.filter(edge=>edge!==childEdge&&edge.contextPriority>=0&&edge.zone?.x&&edge.zone?.z)
        .map(edge=>zoneBounds(edge.zone))];
    for(const {position} of Object.values(room.layout.arrivals??{})) {
      if(position) obstacles.push(paddedPoint(position,.65));
    }
    if (interior?.arrival?.position) obstacles.push(paddedPoint(interior.arrival.position,.65));
  } finally {
    world.dispose();
  }
  const models=await Promise.all(modelFixtures.map(async fixture=>{
    const piece=room.kitPieces.find(piece=>piece.id===fixture.id);
    const block=placedModelSource(room,lens,piece);
    const placement=hostedModelPlacement(layout,fixture);
    if (!block) return paddedPoint(placement.slot,.6);
    const bounds=await measureHostedModel(block,room,lens);
    return modelPlacementBounds(bounds,placement);
  }));
  return {layout,ground,obstacles:[...obstacles,...models]};
}
