import * as THREE from '../vendor/three/three.module.min.js';

const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const EPSILON = 1e-8;

function segmentsDistanceSq(p, q, a, b) {
  const ux = q.x-p.x, uy = q.y-p.y, uz = q.z-p.z, vx = b.x-a.x, vy = b.y-a.y, vz = b.z-a.z;
  const wx = p.x-a.x, wy = p.y-a.y, wz = p.z-a.z;
  const aa = ux*ux+uy*uy+uz*uz, bb = ux*vx+uy*vy+uz*vz, cc = vx*vx+vy*vy+vz*vz;
  const dd = ux*wx+uy*wy+uz*wz, ee = vx*wx+vy*wy+vz*wz, denom = aa*cc-bb*bb;
  let s = aa < EPSILON ? 0 : denom > EPSILON ? clamp((bb*ee-cc*dd)/denom, 0, 1) : 0;
  let t = cc < EPSILON ? 0 : (bb*s+ee)/cc;
  if (t < 0) { t = 0; s = aa < EPSILON ? 0 : clamp(-dd/aa, 0, 1); }
  else if (t > 1) { t = 1; s = aa < EPSILON ? 0 : clamp((bb-dd)/aa, 0, 1); }
  const dx = wx+s*ux-t*vx, dy = wy+s*uy-t*vy, dz = wz+s*uz-t*vz;
  return dx*dx+dy*dy+dz*dz;
}

/** Static mesh collision; no bounding-box wall that fills the real doorway.
 *  The index is CPU-only, shares the drawn surface's coordinates, and adds no
 *  meshes or draw calls. Discard it when the authorized model is released.
 */
export class ModelPlaceCollision {
  constructor(surface, {cellSize = 1, maxEntries = 2000000} = {}) {
    if (!Number.isFinite(cellSize) || cellSize <= 0) throw new Error('Invalid collision cell size.');
    this.surface = surface; this.cellSize = cellSize; this.cells = new Map();
    this.bounds = new Float32Array(surface.triangles.length / 9 * 2);
    this.seen = new Uint32Array(surface.triangles.length / 9); this.stamp = 0;
    this.triangle = new THREE.Triangle(); this.normal = new THREE.Vector3(); this.closest = new THREE.Vector3();
    this.start = new THREE.Vector3(); this.end = new THREE.Vector3(); this.hit = new THREE.Vector3(); this.ray = new THREE.Ray();
    let entries = 0;
    for (let id = 0; id < this.seen.length; id++) {
      const i = id * 9, t = surface.triangles;
      const minX = Math.floor(Math.min(t[i],t[i+3],t[i+6])/cellSize), maxX = Math.floor(Math.max(t[i],t[i+3],t[i+6])/cellSize);
      const minZ = Math.floor(Math.min(t[i+2],t[i+5],t[i+8])/cellSize), maxZ = Math.floor(Math.max(t[i+2],t[i+5],t[i+8])/cellSize);
      entries += (maxX-minX+1)*(maxZ-minZ+1);
      if (entries > maxEntries) throw new Error('Model Place collision index exceeds its memory budget.');
      this.bounds[id*2] = Math.min(t[i+1],t[i+4],t[i+7]); this.bounds[id*2+1] = Math.max(t[i+1],t[i+4],t[i+7]);
      for (let x = minX; x <= maxX; x++) for (let z = minZ; z <= maxZ; z++) {
        const key = x+','+z; let cell = this.cells.get(key);
        if (!cell) this.cells.set(key, cell = []);
        cell.push(id);
      }
    }
    for (const [key, cell] of this.cells) this.cells.set(key, new Uint32Array(cell));
    this.stats = {triangles: this.seen.length, cells: this.cells.size, entries,
      typedArrayBytes: surface.triangles.byteLength + this.bounds.byteLength + this.seen.byteLength + entries*4,
      lastCandidates: 0, lastTested: 0};
  }
  readTriangle(id) {
    const i = id*9, t = this.surface.triangles;
    this.triangle.a.fromArray(t,i); this.triangle.b.fromArray(t,i+3); this.triangle.c.fromArray(t,i+6);
    return this.triangle;
  }
  someCandidate(x,z,radius,inspect) {
    this.stamp = (this.stamp+1) >>> 0;
    if (!this.stamp) { this.seen.fill(0); this.stamp = 1; }
    const size = this.cellSize; this.stats.lastCandidates = 0; this.stats.lastTested = 0;
    for (let cx = Math.floor((x-radius)/size); cx <= Math.floor((x+radius)/size); cx++) {
      for (let cz = Math.floor((z-radius)/size); cz <= Math.floor((z+radius)/size); cz++) {
        for (const id of this.cells.get(cx+','+cz) ?? []) {
          if (this.seen[id] === this.stamp) continue;
          this.seen[id] = this.stamp; this.stats.lastCandidates++;
          if (inspect(id)) return true;
        }
      }
    }
    return false;
  }
  capsuleClear(feet, {radius = .22, height = 1.9, floorClearance = .04} = {}) {
    if (!feet.every(Number.isFinite) || !(radius > 0 && height > radius*2 && floorClearance >= 0)) return false;
    const [x,y,z] = feet, low = y+radius+floorClearance, high = y+height-radius;
    this.start.set(x,low,z); this.end.set(x,high,z);
    const blocked = this.someCandidate(x,z,radius,id => {
      if (this.bounds[id*2] > y+height || this.bounds[id*2+1] < y+floorClearance) return false;
      this.stats.lastTested++;
      const triangle = this.readTriangle(id), {a,b,c} = triangle;
      triangle.getNormal(this.normal);
      const denom = this.normal.y*(high-low);
      if (Math.abs(denom) > EPSILON) {
        const t = this.normal.dot(this.hit.subVectors(a,this.start))/denom;
        if (t >= 0 && t <= 1) {
          this.hit.copy(this.start).lerp(this.end,t);
          if (triangle.containsPoint(this.hit)) return true;
        }
      }
      let distance = triangle.closestPointToPoint(this.start,this.closest).distanceToSquared(this.start);
      distance = Math.min(distance,triangle.closestPointToPoint(this.end,this.closest).distanceToSquared(this.end),
        segmentsDistanceSq(this.start,this.end,a,b),segmentsDistanceSq(this.start,this.end,b,c),segmentsDistanceSq(this.start,this.end,c,a));
      return distance < radius*radius-EPSILON;
    });
    return !blocked;
  }
  supportAt(x,z,{fromY,maxDrop = .3,baseFloor = null} = {}) {
    let floor = Number.isFinite(baseFloor) && baseFloor <= fromY && fromY-baseFloor <= maxDrop ? baseFloor : null;
    this.ray.origin.set(x,fromY,z); this.ray.direction.set(0,-1,0);
    this.someCandidate(x,z,0,id => {
      if (this.bounds[id*2] > fromY || this.bounds[id*2+1] < fromY-maxDrop) return false;
      this.stats.lastTested++;
      const triangle = this.readTriangle(id); triangle.getNormal(this.normal);
      if (this.normal.y < .7) return false;
      if (this.ray.intersectTriangle(triangle.a,triangle.b,triangle.c,false,this.hit) && fromY-this.hit.y <= maxDrop) {
        floor = Math.max(floor ?? -Infinity,this.hit.y);
      }
      return false;
    });
    return floor;
  }
  ceilingAt(x,z,aboveY) {
    let ceiling = null;
    this.ray.origin.set(x,aboveY,z); this.ray.direction.set(0,1,0);
    this.someCandidate(x,z,0,id => {
      if (this.bounds[id*2+1] < aboveY) return false;
      this.stats.lastTested++;
      const t = this.readTriangle(id);
      if (this.ray.intersectTriangle(t.a,t.b,t.c,false,this.hit)) ceiling = Math.min(ceiling ?? Infinity,this.hit.y);
      return false;
    });
    return ceiling;
  }
  /** Swept body checks bound each step, including a long discrete input. */
  segmentClear(from,to,body) {
    const distance = Math.hypot(...to.map((value,i)=>value-from[i]));
    const steps = Math.max(1,Math.ceil(distance/.1));
    if (steps > 10000 || !Number.isFinite(distance)) return false;
    for (let step = 0; step <= steps; step++) {
      if (!this.capsuleClear(from.map((value,i)=>value+(to[i]-value)*step/steps),body)) return false;
    }
    return true;
  }
  walk(from,to,{maxStep = .22,maxDrop = .3,baseFloor = null,...body} = {}) {
    const length = Math.hypot(to[0]-from[0],to[2]-from[2]);
    const steps = Math.max(1,Math.ceil(length/.1)), radius = body.radius ?? .22;
    if (steps > 10000 || !from.every(Number.isFinite) || !to.every(Number.isFinite)) return null;
    let feet = [...from];
    for (let step = 1; step <= steps; step++) {
      const x = from[0]+(to[0]-from[0])*step/steps, z = from[2]+(to[2]-from[2])*step/steps;
      const support = {fromY:feet[1]+maxStep,maxDrop:maxStep+maxDrop,baseFloor};
      let y = this.supportAt(x,z,support);
      // A low threshold reaches the leading edge of the foot before its centre.
      // Step up first, checking headroom, rather than sweep through the riser.
      if (length) {
        for (const direction of [-1,1]) {
          const edge = this.supportAt(x+(to[0]-from[0])*radius/length*direction,z+(to[2]-from[2])*radius/length*direction,support);
          if (edge !== null) y = Math.max(y ?? -Infinity,edge);
        }
      }
      if (y === null) return null;
      const raised = [feet[0],Math.max(feet[1],y),feet[2]];
      if (!this.segmentClear(feet,raised,body) || !this.segmentClear(raised,[x,y,z],body)) return null;
      feet = [x,y,z];
    }
    return feet;
  }
}
