import {
  PATH_FRAME_APERTURE, PATH_FRAME_TRIM, SHELF_PANEL, TEMPLATE_PIECES,
  templatePieceBounds, templatePieceMount,
} from './template-pieces.js';
import {isUploadSource, sourceStateMessage} from './source-media.js';

const woodDark='#735c48';
const timber='#ae8a63';
const metal='#475955';
const ivory='#e6ddc8';
const fileKinds={ 'hosted-photo':'framed-print', 'hosted-page':'page-card' };

const part=(world,marker)=>(x,y,z,width,height,depth,colour,material='stone',rotation)=>
  world.box(x,y,z,width,height,depth,colour,material,marker,rotation);

export function drawTemplatePathFrame(world, marker, settings = TEMPLATE_PIECES['path-frame'].defaultSettings) {
  const box=part(world,marker);
  const {width,height}=PATH_FRAME_APERTURE;
  const trim=PATH_FRAME_TRIM,depth=.19;
  const {archetype,colour,state}=settings;
  const jamb=width/2+trim/2;
  for (const side of [-1,1]) box(side*jamb,height/2,0,trim,height,depth,colour,'wood');

  if (archetype==='Arch') {
    const span=width+trim;
    const arch=(x)=>height+trim*.95+.157*(1-(2*x/span)**2);
    for (let index=0;index<8;index++) {
      const start=span*(index/8-.5),end=start+span/8;
      const delta=arch(end)-arch(start);
      box((start+end)/2,(arch(start)+arch(end))/2,0,Math.hypot(end-start,delta)+.014,trim,depth,
        colour,'wood',[0,0,Math.atan2(delta,end-start)]);
    }
  } else {
    box(0,height+trim/2,0,width+2*trim,trim,depth,colour,'wood');
  }
  if (archetype==='Wood Door') {
    const closed=state==='Closed';
    const leafWidth=closed?width-.014:.085;
    const leafCentre=closed?0:-width/2-leafWidth/2;
    box(leafCentre,height/2,-.028,leafWidth,height-.03,.055,woodDark,'wood');
    if (closed) {
      for (const y of [.52,1.47]) box(0,y,.009,.76,.76,.021,colour,'wood');
      box(.38,1.02,.03,.047,.047,.035,'#b9a573');
    }
  } else if (archetype==='Curtain') {
    const folds=state==='Closed'?10:2;
    for (let i=0;i<folds;i++) {
      const foldWidth=folds===2?.075:.108;
      const x=folds===2?(i===0?-1:1)*(width+foldWidth)/2:width*((i+.5)/folds-.5);
      box(x,height/2,-.025,foldWidth,height-.025,.045+(i%2)*.022,colour);
    }
  } else if (state==='Closed') {
    box(0,1.02,-.045,width-.04,2.04,.035,woodDark);
  }

  const nameplate=settings.nameplate?.trim();
  if (marker && nameplate) {
    const p=world.transform(0,archetype==='Arch'?2.38:2.23,.13);
    world.label(nameplate,'',p.x,p.y,p.z,marker,1.2,'#cfad82');
  }
}

function drawPinboard(box, {width,height,depth}, {backing}) {
  const fill={Cork:'#a98155',Linen:'#cebda2',Slate:'#4f6167'}[backing];
  const rim=.028;
  box(0,0,.016,width,height,.032,fill);
  for (const side of [-1,1]) {
    box(side*(width-rim)/2,0,depth/2,rim,height,depth,woodDark,'wood');
    box(0,side*(height-rim)/2,depth/2,width-2*rim,rim,depth,woodDark,'wood');
  }
}

function drawShelf(world,box,{width,height,depth},settings) {
  const {planes,divider}=templatePieceMount('shelf',settings);
  const panel=SHELF_PANEL,contentsWidth=width-2*panel;
  const colour={Pine:'#b99769',Walnut:'#705345','Painted Metal':'#647673'}[settings.material];
  const material=settings.material==='Painted Metal'?'stone':'wood';
  for (const side of [-1,1]) box(side*(width-panel)/2,height/2,0,panel,height,depth,colour,material);
  for (const y of [...planes,height]) box(0,y-panel/2,0,contentsWidth,panel,depth,colour,material);
  box(0,.034,-.068,contentsWidth,.068,.14,woodDark,material);
  if (divider) {
    box(0,height/2,-(depth-panel)/2,contentsWidth,height,panel,colour,material);
    box(0,(height+planes[0])/2,0,divider,height-planes[0],depth-panel,colour,material);
  }
  world.block(0,0,width,depth);
}

function drawSurface(world,box,{width,height,depth},settings,marker) {
  const top=.053;
  if (settings.shape==='Round') {
    const radius=width/2;
    world.add('cylinder','wood',0,height-top/2,0,radius,top,radius,timber,marker);
    world.add('cylinder','stone',0,(height-top)/2,0,.095,height-top,.095,metal,marker);
    world.add('cylinder','stone',0,.021,0,width*.27,.042,width*.27,metal,marker);
  } else {
    box(0,height-top/2,0,width,top,depth,timber,'wood');
    for (const sideX of [-1,1]) for (const sideZ of [-1,1]) {
      box(sideX*(width/2-.086),(height-top)/2,sideZ*(depth/2-.075),.068,height-top,.068,metal);
    }
  }
  world.block(0,0,width,depth);
}

function drawPage(box,{width,height,depth}) {
  box(0,height/2,-.004,width,height,depth-.008,woodDark,'wood');
  box(0,height/2,depth/2-.004,width-.018,height-.018,.004,ivory);
  for (const [portion,y] of [[.5,.70],[.76,.52],[.73,.42]]) {
    box((portion-.8)*width/2,height*y,depth/2-.001,width*portion,.008,.002,'#9a846c');
  }
}

function drawPrint(box,{width,height,depth}) {
  box(0,height/2,-.004,width,height,depth-.008,woodDark,'wood');
  box(0,height/2,depth/2-.004,width-.035,height-.035,.004,ivory);
  box(0,height/2,depth/2-.0015,width-.075,height-.075,.003,'#7c8a86');
}

function drawBundle(box,{width,height,depth}) {
  const lid=.037;
  box(0,(height-lid)/2,0,width-.018,height-lid,depth-.015,'#a48260');
  box(0,height-lid/2,0,width,lid,depth,'#c0a17a');
  box(0,height*.47,depth/2-.006,width*.55,.052,.006,ivory);
  box(0,height*.57,depth/2-.002,width*.38,.009,.012,metal);
}

function drawToken(world,box,{width,height,depth},marker) {
  box(0,.028,0,width,.056,depth,metal);
  world.add('cylinder','stone',0,height*.65,0,width*.34,height*.70,width*.34,timber,marker);
  box(0,height-.001,0,width*.27,.002,depth*.16,ivory);
  box(width*.105,height-.001,-depth*.045,width*.15,.002,depth*.11,ivory,'stone',[0,Math.PI/4,0]);
}

export function drawTemplateFixture(world, room, piece, block, marker, {photoFrame} = {}) {
  const kind=fileKinds[piece.kind]??piece.kind;
  const definition=Object.hasOwn(TEMPLATE_PIECES,kind)?TEMPLATE_PIECES[kind]:null;
  if (!definition || definition.recordKind!=='Thing') return false;
  const settings={...definition.defaultSettings,...piece.settings};
  const size={...templatePieceBounds(kind,settings),...piece.size};
  const box=part(world,marker);
  switch (kind) {
    case 'pinboard':drawPinboard(box,size,settings);break;
    case 'shelf':drawShelf(world,box,size,settings);break;
    case 'surface':drawSurface(world,box,size,settings,marker);break;
    case 'page-card':drawPage(box,size);break;
    case 'framed-print':
      drawPrint(box,size);
      if (photoFrame && (piece.kind==='hosted-photo'||isUploadSource(block.source))) {
        photoFrame(world,room,block,marker,sourceStateMessage(block),{
          width:size.width-.08,height:size.height-.08,y:size.height/2,z:size.depth/2+.001,
        });
      }
      break;
    case 'box-bundle':drawBundle(box,size);break;
    case 'token-link':drawToken(world,box,size,marker);break;
  }
  const y=(kind==='pinboard'?size.height/2:size.height)+.045;
  const p=world.transform(0,y,size.depth/2+.016);
  const status=sourceStateMessage(block);
  world.label(status?definition.label:block.title??settings.title,status||'',p.x,p.y,p.z,marker,1.25,'#c1cabc');
  return true;
}
