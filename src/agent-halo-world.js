import * as THREE from '../vendor/three/three.module.min.js';
import {ROOMS} from './data.js';
import {agentGrant,agentActing,haloMarker,haloBrightness,HALO_COLOUR} from './agent-halo.js';
export function drawAgentHalo(world,agent,place,x,z){
 const record=agentGrant(agent,place,world.lens,ROOMS);if(!record)return;
 const geometry=new THREE.TorusGeometry(.32,.035,6,32),material=new THREE.MeshBasicMaterial({color:HALO_COLOUR,transparent:true,opacity:haloBrightness(false,0)}),mesh=new THREE.Mesh(geometry,material);
 mesh.rotation.x=Math.PI/2;mesh.position.set(x,1.94,z);mesh.userData={id:haloMarker(agent,place),systemHalo:true,agent,place};
 world.scene.add(mesh);world.pickables.push(mesh);world.dynamicResources.push(geometry,material);
 (world.halos??=[]).push({mesh,agent,place});
}
export function updateAgentHalos(world,time){
 for(const halo of world.halos??[]){const record=agentGrant(halo.agent,halo.place,world.lens,ROOMS);halo.mesh.visible=!!record;const acting=!!record&&agentActing(halo.agent,halo.place,record.grant.id);halo.mesh.userData.acting=acting;halo.mesh.material.opacity=haloBrightness(acting,time,world.reduced);}
}
