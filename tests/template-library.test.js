import assert from 'node:assert/strict';
import test from 'node:test';
import {resolveTemplateLayout,validTemplateAnchor} from '../src/template-anchors.js';
import {drawTemplateFixture,drawTemplatePathFrame} from '../src/template-fixtures.js';
import {TEMPLATE_PIECES,PATH_FRAME_APERTURE,suggestFileTitle,templatePieceBounds,templatePieceMount,
  validateTemplateSettings} from '../src/template-pieces.js';
import {TEMPLATE_PRESETS} from '../src/template-presets.js';
import {roomGeometry,stallParameters} from '../src/template-room.js';

const settingsFor=(kind,overrides={})=>({...TEMPLATE_PIECES[kind].defaultSettings,...overrides});
const nearly=(value,expected)=>assert.ok(Math.abs(value-expected)<1e-8,`${value} differs from ${expected}`);
const geometryFor=({kind,settings,...piece})=>{
  const values=settingsFor(kind,settings);
  return {...piece,kind,dimensions:templatePieceBounds(kind,values),mount:templatePieceMount(kind,values)};
};

function recordingWorld() {
  return {boxes:[],solids:[],labels:[],shapes:[],
    box(...args){this.boxes.push(args);},block(...args){this.solids.push(args);},
    label(...args){this.labels.push(args);},add(...args){this.shapes.push(args);},
    transform(x,y,z){return {x,y,z};},
  };
}

test('the library specs protect fixed shapes and give each file a Thing record',()=>{
  assert.deepEqual(Object.keys(TEMPLATE_PIECES),['path-frame','pinboard','shelf','surface','page-card','framed-print','box-bundle','token-link']);
  for(const [kind,definition] of Object.entries(TEMPLATE_PIECES)) {
    assert.doesNotThrow(()=>validateTemplateSettings(kind,definition.defaultSettings));
    assert.equal(definition.limits.minScale,1);
    assert.equal(definition.limits.maxScale,1);
    if(definition.file) assert.equal(definition.recordKind,'Thing');
  }
  assert.equal(TEMPLATE_PIECES['path-frame'].recordKind,'Path');
  assert.throws(()=>validateTemplateSettings('shelf',settingsFor('shelf',{tiers:2.5})),/whole number/);
  assert.throws(()=>validateTemplateSettings('shelf',settingsFor('shelf',{width:2.41})),/limits/);
  assert.throws(()=>validateTemplateSettings('pinboard',settingsFor('pinboard',{width:.79})),/limits/);
  assert.throws(()=>validateTemplateSettings('path-frame',settingsFor('path-frame',{colour:'transparent'})),/colour/);
  assert.throws(()=>validateTemplateSettings('box-bundle',settingsFor('box-bundle',{kind:'Place'})),/Unknown setting/);
});

test('vertical mounts use measured panels and files fit a shelf tier',()=>{
  const settings=settingsFor('shelf',{width:1.2,tiers:5,layout:'Cubby'});
  const bounds=templatePieceBounds('shelf',settings),mount=templatePieceMount('shelf',settings);
  const world=recordingWorld();
  drawTemplateFixture(world,{}, {kind:'shelf',settings},{title:'Archive shelf'},'shelf-marker');
  assert.deepEqual(world.solids,[[0,0,1.2,.35]]);
  assert.equal(mount.planes.length,5);
  assert.equal(mount.divider,.025);
  assert.equal(mount.clearance,.38);
  const panels=world.boxes.filter(([x,y,z,w,h,d])=>!x&&!z&&h===.025&&d===bounds.depth);
  assert.equal(panels.length,6);
  for(const [index,plane] of mount.planes.entries()) {
    nearly(panels[index][1]+.0125,plane);
    nearly(panels[index+1][1]-.0125-plane,.38);
  }
  for(const kind of ['page-card','framed-print','box-bundle','token-link']) {
    const {width,height,depth}=templatePieceBounds(kind);
    assert.ok(height<mount.clearance&&depth<mount.depth&&width<.37);
  }
  for(const [height,y] of [['Coffee',.45],['Desk',.75],['Counter',1]]) {
    const settings=settingsFor('surface',{height,shape:'Round',width:.9});
    const room=recordingWorld();
    drawTemplateFixture(room,{}, {kind:'surface',settings},{title:height},'surface-marker');
    assert.equal(templatePieceMount('surface',settings).shape,'Round');
    assert.equal(templatePieceMount('surface',settings).height,y);
    assert.deepEqual(room.solids,[[0,0,.9,.9]]);
    nearly(room.shapes[0][3]+room.shapes[0][6]/2,y);
  }
});

test('every open Path Frame preserves the 1 × 2.1 m opening and the supplied Path marker',()=>{
  for(const archetype of ['Arch','Wood Door','Curtain']) {
    const world=recordingWorld();
    drawTemplatePathFrame(world,'edge:room/door',settingsFor('path-frame',{archetype,nameplate:'Front door'}));
    for(const [x,y,,width,height,,,,id,rotation] of world.boxes) {
      const angle=rotation?.[2]??0;
      const halfWidth=(Math.abs(Math.cos(angle))*width+Math.abs(Math.sin(angle))*height)/2;
      const halfHeight=(Math.abs(Math.sin(angle))*width+Math.abs(Math.cos(angle))*height)/2;
      assert.ok(Math.abs(x)-halfWidth>=PATH_FRAME_APERTURE.width/2-1e-8||
        y-halfHeight>=PATH_FRAME_APERTURE.height-1e-8);
      assert.equal(id,'edge:room/door');
    }
    assert.equal(world.labels[0][0],'Front door');
    assert.deepEqual(world.solids,[]);
  }
});

test('preset configurations are relative, valid, and ready to reflow when resized',()=>{
  assert.deepEqual(Object.values(TEMPLATE_PRESETS).map(preset=>preset.posture),['Welcome','Work','Show','Keep','Show']);
  for(const preset of Object.values(TEMPLATE_PRESETS)) {
    if(preset.kind==='stall') {
      assert.equal(stallParameters(preset.settings).signboard,'The Stall');
      continue;
    }
    const geometry=roomGeometry(preset.room),pieces=preset.pieces.map(geometryFor);
    for(const {anchor} of [...pieces,...preset.anchors,...preset.routes]) assert.ok(validTemplateAnchor(anchor));
    const result=resolveTemplateLayout(geometry,pieces);
    assert.deepEqual(result.conflicts,[],preset.id);
    assert.deepEqual(result.adjustments,[],preset.id);
    assert.equal(result.placements.length,pieces.length);
    for(const piece of pieces) assert.ok(!Object.hasOwn(piece,'position'));
  }
  const preset=TEMPLATE_PRESETS['front-room'];
  assert.equal(preset.routes[0].roomPreset,'archive');
  const geometry=roomGeometry({...preset.room,width:6.5});
  const result=resolveTemplateLayout(geometry,preset.pieces.map(geometryFor));
  assert.deepEqual(result.conflicts,[]);
  nearly(result.placements.find(piece=>piece.id==='board-right').position[0],1.95);
});

test('human titles remove file syntax and the shaped photo uses the existing safe draw hook',()=>{
  assert.equal(suggestFileTitle('C:\\uploads\\intake_form-draft.pdf'),'Intake Form — Draft');
  assert.equal(suggestFileTitle('ClientWelcome.rev-2.txt'),'Client Welcome — Rev 2');
  assert.equal(suggestFileTitle('NASA_Field_Notes.png'),'NASA Field Notes');
  assert.equal(suggestFileTitle(null,'New photo'),'New photo');
  const world=recordingWorld(),calls=[];
  const source={kind:'upload',status:'revoked'};
  drawTemplateFixture(world,{}, {kind:'hosted-photo'}, {title:'Private title',source},'thing-marker',{
    photoFrame(...args){calls.push(args);},
  });
  assert.equal(calls.length,1);
  assert.equal(calls[0][4],'Source access was revoked.');
  nearly(calls[0][5].width,.21);
  assert.equal(world.labels[0][0],'Framed Print');
});
