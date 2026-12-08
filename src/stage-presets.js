import {AXES,asPair,asHard} from './scores.js';
// Visiting presentation only. No content declaration, permission or Lens is
// changed by a mood. Place overrides live beside its existing local policies.
export const STAGE_PRESETS = Object.freeze({
 Daylight:{name:'Daylight',key:{color:'#fff0d1',intensity:3.1,position:[-13,23,10]},ambient:{sky:'#b9d4e7',ground:'#9b795c',intensity:.85},fog:{color:'#aab9b1',density:.012},sky:{horizon:'#dccbb0',zenith:'#6d9eae',stars:0},motion:true},
 Evening:{name:'Evening',key:{color:'#ffbf83',intensity:2.5,position:[-19,12,8]},ambient:{sky:'#8f9dce',ground:'#826450',intensity:.72},fog:{color:'#656978',density:.018},sky:{horizon:'#bf937c',zenith:'#354661',stars:.42},motion:true},
 Gallery:{name:'Gallery',key:{color:'#fff1da',intensity:2.65,position:[-9,17,10]},ambient:{sky:'#dae1e3',ground:'#b6a48b',intensity:1.05},fog:{color:'#b8b6ad',density:.009},sky:{horizon:'#d9d2bf',zenith:'#8b9eac',stars:0},motion:false},
 Hearth:{name:'Hearth',key:{color:'#ffd6a1',intensity:2.8,position:[-13,16,8]},ambient:{sky:'#afc2c8',ground:'#aa805d',intensity:.8},fog:{color:'#918c7d',density:.014},sky:{horizon:'#d7b18b',zenith:'#758f9d',stars:.12},motion:true},
});
export const stageName = name => typeof name==='string' && Object.hasOwn(STAGE_PRESETS,name);
export function defaultStage(room){
 if(room?.layout?.interior||['gallery-wall','plinth'].includes(room?.layout?.model))return 'Gallery';
 if(room?.district==='night'||['market','night'].includes(room?.layout?.model))return 'Evening';
 if(room?.ownerId||room?.district==='makers')return 'Hearth';
 return 'Daylight';
}
export function placeStage(room,lens={}){
 const saved=lens.access?.policies?.[room?.id]?.presentation?.lighting;
 const authored=room?.presentation?.lighting;
 return STAGE_PRESETS[stageName(saved)?saved:stageName(authored)?authored:defaultStage(room)];
}
export function stageMotionAllowed(preset,lens,{reduced=false,interior=false}={}){
 const limit=asPair(lens.limits?.sensory),hard=asHard(lens.hard?.sensory??null);
 return !!preset?.motion&&!reduced&&!interior&&AXES.every(axis=>limit[axis]>=1&&(hard[axis]===null||hard[axis]>=1));
}
export function lightingRequest(text,place){
 const match=String(text).trim().match(/^(?:please\s+)?(?:make (?:it|this (?:place|room))|set (?:the )?(?:lighting|mood)(?: to)?|switch (?:the )?(?:lighting|mood) to)\s+(daylight|evening|gallery|hearth)(?: lighting| mood)?[.!]?$/i);
 return match?{kind:'lighting',place,preset:match[1][0].toUpperCase()+match[1].slice(1).toLowerCase()}:null;
}
