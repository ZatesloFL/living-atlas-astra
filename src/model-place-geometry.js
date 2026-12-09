import * as THREE from '../vendor/three/three.module.min.js';

// A geometric suggestion, never an authored kind or an access decision. These
// measurements are in model metres, before the published placement transform.
export const MODEL_PLACE_GEOMETRY_VERSION = 1;
const EPSILON = .0001;
const tolerance = .002;
const error = message => { throw new Error('Model Place geometry: ' + message); };

export function modelTriangles(root, {maxTriangles = 100000} = {}) {
  root.updateWorldMatrix(true, true);
  const inverse = root.matrixWorld.clone().invert();
  const matrix = new THREE.Matrix4(), triangle = new THREE.Triangle();
  const values = [], bounds = new THREE.Box3();
  root.traverse(node => {
    if (!node.isMesh) return;
    if (node.isSkinnedMesh || node.isInstancedMesh || node.morphTargetInfluences?.some(Boolean)) {
      error('animated, deformed or instanced surfaces need a static collision surface.');
    }
    const {geometry} = node, position = geometry?.attributes.position, index = geometry?.index;
    if (!position || (index?.count ?? position.count) % 3) error('a surface has no triangle positions.');
    matrix.multiplyMatrices(inverse, node.matrixWorld);
    for (let i = 0; i < (index?.count ?? position.count); i += 3) {
      for (const [j, point] of [triangle.a, triangle.b, triangle.c].entries()) {
        point.fromBufferAttribute(position, index ? index.getX(i + j) : i + j).applyMatrix4(matrix);
        if (![point.x, point.y, point.z].every(Number.isFinite)) error('a surface has invalid coordinates.');
      }
      if (triangle.getArea() < 1e-10) continue;
      if (values.length / 9 >= maxTriangles) error('the surface exceeds the collision triangle budget.');
      for (const point of [triangle.a, triangle.b, triangle.c]) { values.push(...point); bounds.expandByPoint(point); }
    }
  });
  if (bounds.isEmpty()) error('no static triangle surface is available.');
  return {triangles: new Float32Array(values), bounds: {min: bounds.min.toArray(), max: bounds.max.toArray()}};
}

const vertices = (data, i) => [Array.from(data.slice(i, i + 3)), Array.from(data.slice(i + 3, i + 6)), Array.from(data.slice(i + 6, i + 9))];
function clip(poly, axis, at, positive) {
  const result = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const da = (a[axis] - at) * positive, db = (b[axis] - at) * positive;
    if (da >= 0) result.push(a);
    if ((da >= 0) !== (db >= 0)) {
      const t = da / (da - db);
      result.push(a.map((value, k) => value + (b[k] - value) * t));
    }
  }
  return result;
}

function mergedIntervals(polygons, y, axis, lo, hi) {
  const intervals = [];
  for (const poly of polygons) {
    const points = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      if (Math.abs(a[1] - y) < EPSILON) points.push(a[axis]);
      if ((a[1] < y && b[1] > y) || (a[1] > y && b[1] < y)) {
        points.push(a[axis] + (b[axis] - a[axis]) * (y - a[1]) / (b[1] - a[1]));
      }
    }
    if (points.length >= 2) {
      const left = Math.max(lo, Math.min(...points)), right = Math.min(hi, Math.max(...points));
      if (right > left) intervals.push([left, right]);
    }
  }
  intervals.sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const interval of intervals) {
    const last = merged.at(-1);
    if (last && interval[0] <= last[1] + tolerance) last[1] = Math.max(last[1], interval[1]);
    else merged.push([...interval]);
  }
  return merged;
}

function openings(surface, walls, floor) {
  const result = [];
  for (const wall of walls) {
    const {axis, inner, outer, tangentMin, tangentMax, outward} = wall, tangent = axis === 0 ? 2 : 0;
    const polygons = [];
    for (let i = 0; i < surface.triangles.length; i += 9) {
      const poly = clip(clip(vertices(surface.triangles, i), axis, Math.min(inner, outer) - EPSILON, 1), axis, Math.max(inner, outer) + EPSILON, -1);
      if (poly.length >= 3) polygons.push(poly);
    }
    // Windows with sills do not become doors. The floor and a low threshold
    // may meet the opening; a gap must be clear just above walking support.
    const probeY = floor + .1;
    const solid = mergedIntervals(polygons, probeY, tangent, tangentMin, tangentMax);
    const gaps = []; let end = tangentMin;
    for (const [left, right] of solid) { if (left - end >= .55) gaps.push([end, left]); end = Math.max(end, right); }
    if (tangentMax - end >= .55) gaps.push([end, tangentMax]);
    for (const [left, right] of gaps) {
      // The whole wall thickness participates, including trim and the lintel.
      // A narrow slice inset avoids counting the jamb itself as a lintel.
      let top = Infinity;
      for (const polygon of polygons) {
        const inside = clip(clip(polygon, tangent, left + tolerance, 1), tangent, right - tolerance, -1);
        if (!inside.length) continue;
        const min = Math.min(...inside.map(point => point[1])), max = Math.max(...inside.map(point => point[1]));
        if (max < probeY - tolerance) continue;
        top = Math.min(top, Math.max(probeY, min));
      }
      if (!Number.isFinite(top) || top - floor < 1.98) continue;
      const center = [0, floor, 0], normal = [0, 0, 0];
      center[axis] = (inner + outer) / 2; center[tangent] = (left + right) / 2; normal[axis] = outward;
      result.push({center, outward: normal, width: right - left, height: top - floor,
        wallThickness: Math.abs(outer - inner), interval: [left, right], top});
    }
  }
  return result;
}

/** Conservative automatic read for an upright, rectangular, single-floor room.
 *  Unsupported/ambiguous geometry returns the specific declaration still needed.
 *  No model name, mesh name, author, or expected dimensions influence the read.
 */
export function measureModelPlace(surface) {
  const {triangles, bounds} = surface;
  const triangle = new THREE.Triangle(), normal = new THREE.Vector3(), floors = new Map(), planes = new Map();
  for (let i = 0; i < triangles.length; i += 9) {
    triangle.a.fromArray(triangles, i); triangle.b.fromArray(triangles, i + 3); triangle.c.fromArray(triangles, i + 6);
    triangle.getNormal(normal);
    const axis = Math.abs(normal.x) > .99999 ? 0 : Math.abs(normal.z) > .99999 ? 2 : null;
    const upward = normal.y > .99999;
    if (axis === null && !upward) continue;
    const coordinate = triangle.a.getComponent(upward ? 1 : axis), key = Math.round(coordinate / tolerance);
    const groups = upward ? floors : planes, groupKey = upward ? key : axis + ':' + key;
    const group = groups.get(groupKey) ?? {axis, at: coordinate, area: 0, min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity]};
    group.area += triangle.getArea();
    for (const point of [triangle.a, triangle.b, triangle.c]) for (let k = 0; k < 3; k++) {
      group.min[k] = Math.min(group.min[k], point.getComponent(k)); group.max[k] = Math.max(group.max[k], point.getComponent(k));
    }
    groups.set(groupKey, group);
  }
  const base = {schemaVersion: MODEL_PLACE_GEOMETRY_VERSION, tolerance, bounds, triangleCount: triangles.length / 9,
    method: 'static-triangle-wall-slices', kind: 'suggestion'};
  const need = question => ({...base, status: 'needs-declaration', question});
  const footprint = (bounds.max[0] - bounds.min[0]) * (bounds.max[2] - bounds.min[2]);
  const broad = [...floors.values()].filter(p => p.area >= footprint * .45).sort((a, b) => a.at - b.at);
  if (!broad.length || broad[0].at > bounds.min[1] + .6) return need('Which surface is the floor people should walk on? I could not identify one broad, level floor.');
  // The outside of a flat roof is upward-facing too. A second broad level
  // counts as a possible floor only if there is room to stand above it.
  if (broad.some(p => p.at > broad[0].at + .1 && bounds.max[1] - p.at > 1.98)) {
    return need('Which floor should this Place use? The model has more than one broad level.');
  }
  const floor = broad.filter(p => p.at <= broad[0].at + .1).at(-1), walls = [];
  for (const axis of [0, 2]) for (const outward of [-1, 1]) {
    const tangent = axis === 0 ? 2 : 0, edge = outward < 0 ? floor.min[axis] : floor.max[axis];
    const candidates = [...planes.values()].filter(p => p.axis === axis && Math.abs(p.at - edge) < .6 &&
      p.min[1] <= floor.at + .05 && p.max[1] >= floor.at + 1.98 &&
      p.max[tangent] - p.min[tangent] >= (floor.max[tangent] - floor.min[tangent]) * .8);
    const strongest = Math.max(0, ...candidates.map(p => p.area));
    const faces = candidates.filter(p => p.area >= strongest * .65);
    if (faces.length < 2) return need('Where are this Place’s enclosing walls? I could not identify four wall pairs around the floor.');
    faces.sort((a, b) => (a.at - b.at) * outward);
    const inner = faces[0].at, outer = faces.at(-1).at;
    if (Math.abs(inner - outer) < .01 || Math.abs(inner - outer) > .6) return need('Where are this Place’s enclosing walls? The wall thickness is ambiguous.');
    walls.push({axis, outward, inner, outer, tangentMin: floor.min[tangent], tangentMax: floor.max[tangent]});
  }
  const min = [walls[0].inner, floor.at, walls[2].inner], max = [walls[1].inner, bounds.max[1], walls[3].inner];
  for (const wall of walls) { const tangent = wall.axis === 0 ? 2 : 0; wall.tangentMin = min[tangent]; wall.tangentMax = max[tangent]; }
  const doors = openings(surface, walls, floor.at);
  const result = {...base, floor: floor.at, interior: {min, max}, walls, openings: doors};
  if (doors.length !== 1) return {...result, status: 'needs-declaration', question: doors.length ?
    'Which of these openings should be this Place’s entrance?' :
    'Where is this Place’s entrance? I could not identify a floor-level opening with enough clearance to walk through.'};
  return {...result, status: 'measured', doorway: doors[0]};
}

export function modelPlacePoint(point, pose, inverse = false) {
  const {position, yaw, scale} = pose;
  if (!Array.isArray(position) || position.length !== 3 || !position.every(Number.isFinite) ||
    !Number.isFinite(yaw) || !Number.isFinite(scale) || scale <= 0) error('a published position, yaw and positive uniform scale are required.');
  const p = new THREE.Vector3(...point);
  if (inverse) p.sub(new THREE.Vector3(...position)).applyAxisAngle(new THREE.Vector3(0, 1, 0), -yaw).divideScalar(scale);
  else p.multiplyScalar(scale).applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw).add(new THREE.Vector3(...position));
  return p.toArray();
}

export function modelDoorAtPose(door, pose) {
  const center = modelPlacePoint(door.center, pose);
  const outward = new THREE.Vector3(...door.outward).applyAxisAngle(new THREE.Vector3(0,1,0),pose.yaw).toArray();
  return {center,outward,width:door.width*pose.scale,height:door.height*pose.scale,
    top:center[1]+door.height*pose.scale,wallThickness:door.wallThickness*pose.scale};
}

/** Returns intent only. The crossing engine must check the Lens/terms and
 *  commit its usual receipt before it changes Place or presence.
 */
export function modelDoorIntent(door, from, to, {radius = .22, height = 1.9} = {}) {
  const [nx,,nz] = door.outward;
  const signed = point => (point[0] - door.center[0])*nx + (point[2] - door.center[2])*nz;
  const a = signed(from), b = signed(to);
  if (a === 0 || a === b || a * b > 0) return null;
  const t = a / (a - b), crossing = from.map((value, i) => value + (to[i] - value) * t);
  const lateral = (crossing[0] - door.center[0])*nz - (crossing[2] - door.center[2])*nx;
  if (Math.abs(lateral) + radius > door.width / 2 + EPSILON ||
    crossing[1] < door.center[1] - .04 || crossing[1] + height > door.top + EPSILON) return null;
  return {direction: b < a ? 'enter' : 'exit', position: crossing};
}

// Wall slicing is a setup operation. Keep it off the visiting render loop;
// transfer a temporary copy so the collision index retains the same surface.
export function measureModelPlaceAsync(surface, {signal} = {}) {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./model-place-worker.js', import.meta.url), {type:'module'});
    const close = () => { worker.terminate(); signal?.removeEventListener('abort', abort); };
    const abort = () => { close(); reject(signal.reason); };
    signal?.addEventListener('abort', abort, {once:true});
    worker.onmessage = ({data}) => { close(); data.error ? reject(new Error(data.error)) : resolve(data.measurement); };
    worker.onerror = () => { close(); reject(new Error('The model geometry could not be measured.')); };
    try {
      const triangles = surface.triangles.slice();
      worker.postMessage({triangles,bounds:surface.bounds}, [triangles.buffer]);
    } catch (error) { close(); reject(error); }
  });
}
