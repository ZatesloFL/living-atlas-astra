import {stageName} from './stage-presets.js';
import {PATH_FRAME_APERTURE} from './template-pieces.js';

const immutable = entries => Object.freeze(Object.fromEntries(entries.map(([name,values])=>[name,Object.freeze(values)])));

export const ROOM_PROPORTIONS = immutable([
  ['Cozy',{width:3.5,depth:4,height:2.8}],
  ['Standard',{width:5,depth:5,height:3.2}],
  ['Open',{width:8,depth:7,height:3.8}],
]);

export const ROOM_PALETTES = immutable([
  ['Terracotta',{wall:'#ddaa8c',accent:'#a9573e',floor:'#9b7153',floorMaterial:'tile',trim:'#ddc6a7'}],
  ['Sage',{wall:'#b7c0a5',accent:'#677c64',floor:'#ac8f6b',floorMaterial:'wood',trim:'#e0d5bc'}],
  ['Linen',{wall:'#dfd1b9',accent:'#b29c7c',floor:'#a98361',floorMaterial:'wood',trim:'#f1e0c2'}],
  ['Slate',{wall:'#a4afb5',accent:'#5f6e77',floor:'#777d7f',floorMaterial:'stone',trim:'#c4c8c2'}],
  ['Ochre',{wall:'#e1c48b',accent:'#ad8046',floor:'#9e755b',floorMaterial:'tile',trim:'#eee0b7'}],
  ['Dusk',{wall:'#b4a7bb',accent:'#6a5d78',floor:'#796d72',floorMaterial:'stone',trim:'#e2d0c7'}],
]);

export const ROOM_DEFAULTS = Object.freeze({
  ...ROOM_PROPORTIONS.Standard,entryOffset:0,palette:'Linen',lighting:'Daylight',windows:Object.freeze([]),
});
export const STALL_DEFAULTS = Object.freeze({
  width:3.5,awningColor:'#aa634c',awningStripe:true,shutter:'Open',signboard:'',
});
export const ROOM_WALL_THICKNESS = .18;
export const ROOM_ENTRY = Object.freeze({...PATH_FRAME_APERTURE,margin:.35,landingWidth:1.55,landingDepth:1.5});

const WALL_WINDOWS = immutable([
  ['Tall',{width:.67,height:1.52,bottom:.65}],
  ['Wide',{width:1.38,height:.94,bottom:.96}],
  ['Arched',{width:.98,height:1.54,bottom:.74,rise:.49}],
]);
const SKYLIGHT = {width:1.12,depth:.88};
const WALLS = ['front','back','left','right'];
const WINDOW_GAP = .2;
const finiteRange = (n,min,max) => Number.isFinite(n)&&n>=min&&n<=max;
const clamp = (n,min,max) => Math.min(max,Math.max(min,n));

export function roomParameters(settings={}) {
  const proportions=settings.proportions??'Standard';
  if(!Object.hasOwn(ROOM_PROPORTIONS,proportions))throw new Error('Choose Cozy, Standard or Open proportions.');
  const {width,depth,height,entryOffset,palette,lighting,windows}={...ROOM_DEFAULTS,...ROOM_PROPORTIONS[proportions],...settings};
  if(!finiteRange(width,3,8)||!finiteRange(depth,3,8)||!finiteRange(height,2.6,4.2)) {
    throw new Error('Room width and depth must be 3–8 metres, with a ceiling 2.6–4.2 metres high.');
  }
  const entryLimit=width/2-ROOM_ENTRY.width/2-ROOM_ENTRY.margin;
  if(!finiteRange(entryOffset,-entryLimit,entryLimit))throw new Error('Move the entry farther from the corner.');
  if(!Object.hasOwn(ROOM_PALETTES,palette))throw new Error('Choose a Room palette.');
  if(!stageName(lighting))throw new Error('Choose Daylight, Evening, Gallery or Hearth lighting.');
  if(!Array.isArray(windows)||windows.length>4)throw new Error('A Room can have up to four windows.');
  const normalized = windows.map(window=>{
    const {style,wall=style==='Skylight'?'roof':undefined,along=.5,across=.5}=window??{};
    if(!finiteRange(along,0,1)||!finiteRange(across,0,1))throw new Error('Place the window within its wall or roof.');
    if(style==='Skylight'&&wall==='roof')return {style,wall,along,across};
    if(!Object.hasOwn(WALL_WINDOWS,style)||!['back','left','right'].includes(wall)) {
      throw new Error('Place a window on the back or side wall, or place a skylight in the roof.');
    }
    return {style,wall,along};
  });
  return {width,depth,height,entryOffset,palette,lighting,windows:normalized};
}

function centerOnSpan(along,length,opening) {
  const limit=(length-opening)/2-WINDOW_GAP;
  return clamp((along-.5)*length,-limit,limit);
}

/** Floor-centre origin, clear interior dimensions, front towards +Z. */
export function roomGeometry(settings) {
  const room=roomParameters(settings);
  const {width,depth,height,entryOffset,palette}=room;
  const {width:doorWidth,height:doorHeight,landingWidth,landingDepth}=ROOM_ENTRY;
  const entry={offset:entryOffset,z:depth/2,width:doorWidth,height:doorHeight};
  const landing={minX:Math.max(-width/2,entryOffset-landingWidth/2),maxX:Math.min(width/2,entryOffset+landingWidth/2),
    minZ:depth/2-landingDepth,maxZ:depth/2};
  const walls=Object.fromEntries(WALLS.map(key=>{
    const transverses=key==='front'||key==='back';
    const outward=key==='front'||key==='right'?1:-1;
    const plane=outward*(transverses?depth:width)/2;
    return [key,{key,length:transverses?width:depth,plane,outward,height,openings:[]}];
  }));
  walls.front.openings.push({style:'Entry',min:entryOffset-doorWidth/2,max:entryOffset+doorWidth/2,bottom:0,top:doorHeight});

  const skylights=[],windows=[];
  for(const window of room.windows) {
    if(window.style==='Skylight') {
      const centerX=centerOnSpan(window.along,width,SKYLIGHT.width);
      const centerZ=centerOnSpan(window.across,depth,SKYLIGHT.depth);
      const min=centerX-SKYLIGHT.width/2,max=centerX+SKYLIGHT.width/2;
      const bottom=centerZ-SKYLIGHT.depth/2,top=centerZ+SKYLIGHT.depth/2;
      if(skylights.some(other=>min<other.max+WINDOW_GAP&&max>other.min-WINDOW_GAP&&
          bottom<other.top+WINDOW_GAP&&top>other.bottom-WINDOW_GAP)) {
        throw new Error('Move the skylights farther apart.');
      }
      skylights.push({...window,...SKYLIGHT,min,max,bottom,top});
      continue;
    }
    const wall=walls[window.wall],profile=WALL_WINDOWS[window.style];
    const center=centerOnSpan(window.along,wall.length,profile.width);
    const min=center-profile.width/2,max=center+profile.width/2,top=profile.bottom+profile.height;
    if(wall.openings.some(other=>min<other.max+WINDOW_GAP&&max>other.min-WINDOW_GAP)) {
      throw new Error('Move the windows farther apart or put them on different walls.');
    }
    const cutout={...window,...profile,along:.5+center/wall.length,min,max,top};
    wall.openings.push(cutout);
    windows.push(cutout);
  }
  return {...room,palette:ROOM_PALETTES[palette],walls,entry,landing,windows,skylights};
}

/** Convert an existing Path's door anchor to the shell's floor-centre origin. */
export function templateRoomExteriorPlacement(frontage,settings) {
  const {depth,entryOffset}=roomParameters(settings);
  const {door:[x,z],facing=0}=frontage;
  const sin=Math.sin(facing),cos=Math.cos(facing);
  return {slot:[x-entryOffset*cos-depth/2*sin,z+entryOffset*sin-depth/2*cos],facing,scale:1,oriented:true};
}

export function stallParameters(settings={}) {
  const {width,awningColor,awningStripe,shutter,signboard}={...STALL_DEFAULTS,...settings};
  if(!finiteRange(width,2.5,5))throw new Error('A Stall is 2.5–5 metres wide.');
  if(typeof awningColor!=='string'||!/^#[0-9a-f]{6}$/i.test(awningColor)||typeof awningStripe!=='boolean') {
    throw new Error('Choose a solid awning colour and whether it has stripes.');
  }
  if(!['Open','Half','Closed'].includes(shutter))throw new Error('Open, half-close or close the shutter.');
  if(typeof signboard!=='string'||[...signboard].length>100)throw new Error('Keep the Stall sign within 100 characters.');
  return {width,awningColor,awningStripe,shutter,signboard};
}
