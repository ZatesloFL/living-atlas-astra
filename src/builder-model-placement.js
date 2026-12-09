import {BUILDER_GRID_METRES,snapBuilderPosition} from './builder-pieces.js';
import {exhibitPlacement} from './kit-placement.js';

const clearance=.22;
const kitLimit=30;
const point=(x,z,padding)=>({minX:x-padding,maxX:x+padding,minZ:z-padding,maxZ:z+padding});
const inside=(inner,outer)=>inner.minX>=outer.minX && inner.maxX<=outer.maxX &&
  inner.minZ>=outer.minZ && inner.maxZ<=outer.maxZ;
const intersects=(a,b)=>a.minX<b.maxX && a.maxX>b.minX && a.minZ<b.maxZ && a.maxZ>b.minZ;

export function hostedModelPlacement(layout,piece) {
  return {...exhibitPlacement(layout,piece),scale:piece.scale??1};
}

export function modelPlacementBounds(bounds,{slot:[x,z],facing,scale,elevation}) {
  const cos=Math.cos(facing),sin=Math.sin(facing);
  const corners=[bounds.min[0],bounds.max[0]].flatMap(px=>[bounds.min[2],bounds.max[2]].map(pz=>[
    x+scale*(px*cos+pz*sin),z+scale*(pz*cos-px*sin),
  ]));
  const xs=corners.map(corner=>corner[0]),zs=corners.map(corner=>corner[1]);
  return {minX:Math.min(...xs),maxX:Math.max(...xs),minZ:Math.min(...zs),maxZ:Math.max(...zs),
    minY:elevation+scale*bounds.min[1],maxY:elevation+scale*bounds.max[1]};
}

function expanded(area,amount) {
  return {minX:area.minX-amount,maxX:area.maxX+amount,minZ:area.minZ-amount,maxZ:area.maxZ+amount};
}

/** Choose the nearest half-metre draft position that keeps the whole model on open ground. */
export function fitModelPlacement({bounds,layout,ground,obstacles=[],origin,requested,exact=false,scale=1,yaw=0}) {
  const grid=BUILDER_GRID_METRES;
  const baseY=-((layout.elevation??0)+bounds.min[1]*scale)/(layout.scale??1) || 0;
  const snapped=requested && snapBuilderPosition(requested);
  const target=exact?requested:snapped;
  const y=exact || requested?.[1]?requested?.[1]:baseY;
  if (!Number.isFinite(y)||Math.abs(y)>kitLimit) return null;
  const anchor=([x,z])=>hostedModelPlacement(layout,{position:[x,z],facing:yaw,scale,elevation:y});
  const footprint=modelPlacementBounds(bounds,anchor([0,0]));
  const blocking=obstacles.filter(obstacle=>obstacle.maxY===undefined ||
    (obstacle.minY<footprint.maxY && obstacle.maxY>Math.max(.06,footprint.minY)));
  if (origin) blocking.push(point(origin[0],origin[1],.6));
  if (footprint.minY<(ground.minY??0)-1e-8 || footprint.maxY>(ground.maxY??Infinity)) return null;
  const fits=candidate=>inside(candidate,ground)&&blocking.every(obstacle=>!intersects(candidate,obstacle));
  const padded=expanded(footprint,clearance),angle=layout.facing??0,parentScale=layout.scale??1;
  const cos=Math.cos(angle)*parentScale,sin=Math.sin(angle)*parentScale;
  const candidateAt=(x,z)=>{
    const dx=x*cos+z*sin,dz=z*cos-x*sin;
    return {minX:padded.minX+dx,maxX:padded.maxX+dx,minZ:padded.minZ+dz,maxZ:padded.maxZ+dz};
  };
  if (target && fits(candidateAt(target[0],target[2]))) return [target[0],y,target[2]];
  if (exact) return null;

  const center=target?anchor([target[0],target[2]]).slot:origin??layout.approach??layout.slot;
  let nearest=null,bestDistance=Infinity;
  for(let x=-kitLimit;x<=kitLimit;x+=grid) for(let z=-kitLimit;z<=kitLimit;z+=grid) {
    const candidate=candidateAt(x,z);
    const dx=(candidate.minX+candidate.maxX)/2-center[0],dz=(candidate.minZ+candidate.maxZ)/2-center[1];
    const distance=dx*dx+dz*dz;
    if(distance>=bestDistance||!fits(candidate))continue;
    nearest=[x,y,z];
    bestDistance=distance;
  }
  return nearest;
}
