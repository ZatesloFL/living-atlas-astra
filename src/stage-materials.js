import * as THREE from '../vendor/three/three.module.min.js';

// One small generated atlas shared by every visiting scene. RGB modulates the
// authored colour; alpha carries roughness. No added geometry or draw batches.
const size=128,tiles=6,canvas=document.createElement('canvas');canvas.width=size*tiles;canvas.height=size;
const ctx=canvas.getContext('2d'),pixels=ctx.createImageData(canvas.width,canvas.height);
let seed=208;const noise=()=>((seed=(1664525*seed+1013904223)>>>0)/4294967296);
for(let y=0;y<size;y++)for(let x=0;x<size*tiles;x++){
 const type=Math.floor(x/size),u=x%size,n=noise();let value,tint=[1,1,1];
 if(type===0)value=.84+n*.13+Math.sin(u*.17)*Math.sin(y*.13)*.025;
 if(type===1)value=.8+n*.065+Math.sin(y*.55+Math.sin(u*.045)*1.8)*.07+Math.sin(y*2.1+u*.03)*.035;
 if(type===2)value=.84+n*.06+(u%4<2?.04:-.02)+(y%4<2?.04:-.02);
 if(type===3)value=.93+n*.04+Math.sin(u*.09)*Math.sin(y*.08)*.02;
 if(type===4){const row=Math.floor(y/32),col=Math.floor((u+(row%2)*16)/32),grout=y%32<1||(u+(row%2)*16)%32<1;value=grout?.67:.88+n*.07+Math.sin(col*12.1+row*7.3)*.04;}
 if(type===5){const patch=Math.sin(u*Math.PI/64+Math.sin(y*Math.PI/64))*Math.sin(y*Math.PI/64);value=.88+n*.07+patch*.075;tint=[1.02+patch*.035,1,.92-patch*.04];}
 const i=(y*canvas.width+x)*4,rgb=tint.map(t=>Math.round(Math.max(0,Math.min(1,value*t))*255));
 pixels.data.set([...rgb,Math.round((type===1?.72:type===2?.94:.88)*255)],i);
}
ctx.putImageData(pixels,0,0);
const texture=new THREE.CanvasTexture(canvas);texture.colorSpace=THREE.NoColorSpace;texture.anisotropy=4;
export function stageSurface(mat,{sx,sy,sz,id,color}={}){
 if(mat==='wood')return 1;
 if((id?.startsWith('staff:')||id?.startsWith('person:'))&&mat==='stone')return 2;
 if(mat==='ground'){const c=new THREE.Color(color);return c.g>Math.max(c.r,c.b)*1.08?5:4;}
 return mat==='stone'&&sy>2&&Math.max(sx,sz)>4?3:0;
}
export function stageMaterial(source,uniforms){
 const material=source.clone();material.userData.stage=true;
 material.onBeforeCompile=shader=>{
  Object.assign(shader.uniforms,{stageAtlas:{value:texture},stageTime:uniforms.time,stageMotion:uniforms.motion});
  shader.vertexShader=shader.vertexShader.replace('#include <common>',`#include <common>
   varying vec2 vStageUV; varying float vStageSurface;
   uniform float stageTime,stageMotion;
   #ifdef USE_INSTANCING
    attribute float stageSurface; attribute vec2 stageSway;
   #endif`);
  shader.vertexShader=shader.vertexShader.replace('#include <project_vertex>',`
   vStageSurface=0.;
   #ifdef USE_INSTANCING
    vStageSurface=stageSurface;
    transformed.x+=stageMotion*stageSway.x*sin(stageTime*.65+stageSway.y)*max(0.,position.y+.8);
   #endif
   vec4 stagePosition=vec4(transformed,1.);vec3 stageNormal=normal;
   #ifdef USE_INSTANCING
    stagePosition=instanceMatrix*stagePosition;
    stageNormal=mat3(instanceMatrix)*stageNormal;
   #endif
   vec3 stageWorld=(modelMatrix*stagePosition).xyz;
   stageNormal=abs(mat3(modelMatrix)*stageNormal);
   vStageUV=stageNormal.y>stageNormal.x&&stageNormal.y>stageNormal.z?stageWorld.xz:(stageNormal.x>stageNormal.z?stageWorld.zy:stageWorld.xy);
   vStageUV*=vStageSurface>4.5?.09:(vStageSurface>3.5?.35:(vStageSurface==1.?1.6:2.4));
   #include <project_vertex>`);
  shader.fragmentShader=shader.fragmentShader.replace('#include <common>',`#include <common>
   varying vec2 vStageUV; varying float vStageSurface; uniform sampler2D stageAtlas;`);
  shader.fragmentShader=shader.fragmentShader.replace('#include <color_fragment>',`#include <color_fragment>
   vec2 tiled=clamp(fract(vStageUV),.006,.994);
   vec4 stageTex=texture2D(stageAtlas,vec2((tiled.x+vStageSurface)/6.,tiled.y));
   diffuseColor.rgb*=stageTex.rgb;`);
  shader.fragmentShader=shader.fragmentShader.replace('#include <roughnessmap_fragment>',`#include <roughnessmap_fragment>
   roughnessFactor=clamp(roughnessFactor*.72+stageTex.a*.28,.35,1.);`);
 };
 material.customProgramCacheKey=()=> 'atlas-stage-v2';
 return material;
}
export function stageGeometry(base,items){
 const geometry=base.clone();
 geometry.setAttribute('stageSurface',new THREE.InstancedBufferAttribute(new Float32Array(items.map(p=>p.surface??0)),1));
 geometry.setAttribute('stageSway',new THREE.InstancedBufferAttribute(new Float32Array(items.flatMap(p=>[p.sway??0,(p.x*1.7+p.z*.9)%6.28])),2));
 return geometry;
}
