import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveVisitorCascade} from '../src/visitor-cascade.js';
import {resolveTemplateLayout} from '../src/template-anchors.js';

const graph=[{id:'place'},{id:'shelf',parents:['place']},{id:'box',parents:['place','shelf']},{id:'page',parents:['place','box']},{id:'print',parents:['place','shelf']}];
const cascade=(nodes,{hard=[],soft=[],revealed=[],owns=[]}={})=>resolveVisitorCascade(nodes,{hard:n=>hard.includes(n.id),soft:n=>soft.includes(n.id),revealed:n=>revealed.includes(n.id),owns:n=>owns.includes(n.id)});
test('a hard-filtered Place or host takes every descendant with it before child policy or peeks',()=>{
 for(const root of ['place','shelf','box']){
  const evaluated=[];const view=resolveVisitorCascade(graph,{hard:n=>{evaluated.push(n.id);return n.id===root;},soft:()=>false,revealed:()=>true,owns:()=>true});
  assert.equal(view.state(root).state,'absent');assert.equal(view.state('page').state,'absent');assert.equal(view.state('page').peekable,false);assert(!evaluated.includes('page'));
  assert.deepEqual(view.state('page'),view.state('unknown'));
  assert(!view.retained.includes('page'));
 }
});
test('soft frosting retains its slot, conceals descendants, and never reveals a child hard floor',()=>{
 const held=cascade(graph,{hard:['page'],soft:['box']});assert.equal(held.state('box').state,'frosted');assert.equal(held.state('box').label,'Held back by your Lens');assert(held.allows({id:'box'}));assert(!held.allows('page'));
 for(const option of [{revealed:['box']},{owns:['box']}]){
  const shown=cascade(graph,{hard:['page'],soft:['box'],...option});assert.equal(shown.state('box').state,'visible');assert.equal(shown.state('page').state,'absent');
 }
});
test('missing hosts, cycles, duplicate IDs and malformed or throwing hard decisions fail absent',()=>{
 const nodes=[{id:'a',parents:['b']},{id:'b',parents:['a']},{id:'orphan',parents:['missing']},{id:'duplicate'},{id:'duplicate'},{id:'child',parents:['duplicate']}];
 assert.deepEqual(cascade(nodes).retained,[]);
 for(const hard of [()=>undefined,()=>{throw new Error('Unavailable rule');}])assert.deepEqual(resolveVisitorCascade([{id:'x'}],{hard,soft:()=>false}).retained,[]);
});
test('hard absence is order independent and cannot be reversed by an owner or a remembered peek',()=>{
 const options={hard:['shelf'],soft:['box'],revealed:graph.map(n=>n.id),owns:graph.map(n=>n.id)};
 const a=cascade(graph,options),b=cascade([...graph].reverse(),options);for(const n of graph)assert.deepEqual(a.state(n.id),b.state(n.id));assert.deepEqual(a.retained,['place']);
});
test('lane B shelf solver receives only retained items: a hidden neighbour leaves no reserved slot',()=>{
 const room={width:4,depth:4,height:3,walls:{front:{openings:[]},back:{openings:[]},left:{openings:[]},right:{openings:[]}}};
 const shelf={id:'shelf',kind:'shelf',anchor:{posture:'floor',offset:[0,0],yaw:0},dimensions:{width:1.6,height:1,depth:.35},mount:{kind:'shelf',planes:[.4],depth:.35,clearance:.38}};
 const item=id=>({id,kind:'box-bundle',anchor:{posture:'surface',hostId:'shelf',offset:[0,0]},dimensions:{width:.35,height:.2,depth:.2}});
 const pieces=[shelf,item('left'),item('held'),item('right')],nodes=pieces.map(p=>({id:p.id,parents:p.anchor.hostId?[p.anchor.hostId]:[]}));
 const absentView=cascade(nodes,{hard:['held']}),softView=cascade(nodes,{soft:['held']});
 const actual=resolveTemplateLayout(room,pieces,{allows:absentView.allows});
 const counterfactual=resolveTemplateLayout(room,pieces.filter(p=>p.id!=='held'));
 assert.deepEqual(actual,counterfactual);assert.equal(actual.placements.length,3);
 assert.deepEqual(resolveTemplateLayout(room,pieces,{allows:softView.allows}),resolveTemplateLayout(room,pieces));
 assert.equal(resolveTemplateLayout(room,pieces,{allows:cascade(nodes,{hard:['shelf']}).allows}).placements.length,0);
});
