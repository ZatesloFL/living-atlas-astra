const title = {key:'title',label:'Title',type:'text',maxLength:160};
const words = (key, label, maxLength) => ({key,label,type:'text',maxLength,allowEmpty:true});
const choice = (key, label, options) => ({key,label,type:'choice',options});
const measure = (key, label, min, max, step) => ({key,label,type:'number',min,max,step});

function piece(label, posture, defaultSettings, settingsFields, instances, {
  recordKind = 'Thing', blockType = 'text', file = false, drawCalls = 1,
} = {}) {
  return {
    label, posture, recordKind, blockType, file,
    category: file ? 'Files' : 'Workhorses',
    limits:{minScale:1,maxScale:1},
    defaultSettings:{title:label,...defaultSettings},
    settingsFields:[title,...settingsFields], behaviorChoices:[],
    cost:{instances,drawCalls,atlasTiles:0,liveTextures:0},
  };
}

export const TEMPLATE_PIECES = {
  'path-frame':{
    ...piece('Path Frame','wall',{archetype:'Arch',colour:'#aa7653',nameplate:'',state:'Open'},[
      choice('archetype','Frame',['Arch','Wood Door','Curtain']),
      {key:'colour',label:'Frame colour',type:'colour'}, words('nameplate','Nameplate',80),
      choice('state','Appearance',['Open','Closed']),
    ],17,{recordKind:'Path'}), pathType:'door',
  },
  pinboard:piece('Pinboard','wall',{width:1.6,backing:'Cork',layout:'Grid'},[
    measure('width','Width (m)',.8,3,.1),choice('backing','Backing',['Cork','Linen','Slate']),
    choice('layout','Layout',['Grid','Freeform']),
  ],5),
  shelf:piece('Shelf System','floor',{width:1.4,tiers:3,material:'Pine',layout:'Open'},[
    measure('width','Width (m)',.8,2.4,.1),measure('tiers','Tiers',1,5,1),
    choice('material','Material',['Pine','Walnut','Painted Metal']),choice('layout','Layout',['Open','Cubby']),
  ],19),
  surface:piece('Surface','floor',{shape:'Rect',height:'Desk',width:1.35,depth:.7},[
    choice('shape','Shape',['Rect','Round']),choice('height','Height',['Coffee','Desk','Counter']),
    measure('width','Width (m)',.55,2.4,.05),measure('depth','Depth (m)',.45,1.05,.05),
  ],7,{drawCalls:2}),
  'page-card':piece('Page/Card','surface',{text:''},[words('text','Text',1500)],5,{file:true}),
  'framed-print':piece('Framed Print','surface',{text:''},[words('text','Caption',400)],6,{file:true,blockType:'image',drawCalls:2}),
  'box-bundle':piece('Box/Bundle','surface',{text:''},[words('text','Description',400)],6,{file:true}),
  'token-link':piece('Token/Link','surface',{text:'',url:''},[
    words('text','Description',400),{key:'url',label:'Web address',type:'url'}
  ],4,{file:true,blockType:'link',drawCalls:2}),
};

export const PATH_FRAME_APERTURE = Object.freeze({width:1,height:2.1});
export const PATH_FRAME_TRIM = .085;
export const PINBOARD_DEPTH = .048;
export const SHELF_DEPTH = .35;
export const SHELF_CLEARANCE = .38;
export const SHELF_PANEL = .025;
export const SHELF_FIRST_TIER = .095;
const shelfRise = SHELF_CLEARANCE+SHELF_PANEL;
const surfaceHeights = {Coffee:.45,Desk:.75,Counter:1};

export function validateTemplateSettings(kind, settings) {
  if (!Object.hasOwn(TEMPLATE_PIECES,kind)) return;
  const definition=TEMPLATE_PIECES[kind];
  const fields=definition.settingsFields;
  if (!settings || Object.getPrototypeOf(settings)!==Object.prototype ||
      Object.keys(settings).some(key=>!fields.some(field=>field.key===key))) {
    throw new Error(`Unknown setting for ${definition.label}.`);
  }
  for (const {key,label,type,options,min,max,maxLength,allowEmpty} of fields) {
    const value=settings[key];
    if (type==='choice'&&!options.includes(value) ||
        type==='number'&&(!Number.isFinite(value)||value<min||value>max) ||
        type==='text'&&(typeof value!=='string'||(!allowEmpty&&!value.trim())||Array.from(value).length>maxLength)) {
      throw new Error(`${label} is outside the ${definition.label} limits.`);
    }
  }
  if (kind==='shelf' && !Number.isInteger(settings.tiers)) throw new Error('Choose a whole number of shelf tiers.');
  if (kind==='path-frame' && !/^#[0-9a-f]{6}$/i.test(settings.colour)) throw new Error('Choose a solid frame colour.');
  if(kind==='token-link'&&settings.url!==''){
    let url;
    try {url=new URL(settings.url);} catch {throw new Error('Enter a complete web address.');}
    if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.href.length>1800) {
      throw new Error('Use an HTTP or HTTPS address without sign-in details.');
    }
  }
}

export function templatePieceBounds(kind, settings = TEMPLATE_PIECES[kind]?.defaultSettings) {
  switch (kind) {
    case 'path-frame':
      return {width:PATH_FRAME_APERTURE.width+2*PATH_FRAME_TRIM,height:settings.archetype==='Arch'?2.39:2.185,depth:.19};
    case 'pinboard':return {width:settings.width,height:.72,depth:PINBOARD_DEPTH};
    case 'shelf':return {width:settings.width,height:SHELF_FIRST_TIER+settings.tiers*shelfRise,depth:SHELF_DEPTH};
    case 'surface':return {width:settings.width,height:surfaceHeights[settings.height],depth:settings.shape==='Round'?settings.width:settings.depth};
    case 'page-card':return {width:.24,height:.30,depth:.035};
    case 'framed-print':return {width:.29,height:.32,depth:.042};
    case 'box-bundle':return {width:.28,height:.19,depth:.26};
    case 'token-link':return {width:.18,height:.10,depth:.17};
    default:return null;
  }
}

export function templatePieceMount(kind, settings = TEMPLATE_PIECES[kind]?.defaultSettings) {
  switch (kind) {
    case 'shelf':return {kind:'shelf',depth:SHELF_DEPTH-.03,clearance:SHELF_CLEARANCE,sideClearance:SHELF_PANEL,
      ...(settings.layout==='Cubby'?{divider:SHELF_PANEL}:{}),
      planes:Array.from({length:settings.tiers},(_,i)=>SHELF_FIRST_TIER+i*shelfRise)};
    case 'surface':return {kind:'surface',height:surfaceHeights[settings.height],shape:settings.shape};
    case 'pinboard':return {kind:'pinboard',depth:PINBOARD_DEPTH,layout:settings.layout};
    default:return null;
  }
}

const titleWord = /^[\p{Ll}\p{Nd}]+(?:['’][\p{Ll}\p{Nd}]+)?$/u;
const versionSuffix = /[_. -]+(draft|final|copy|v\d+(?:\.\d+)?|rev[_. -]?\d+)$/iu;

export function suggestFileTitle(filename, fallback = 'New file') {
  if (typeof filename!=='string') return fallback;
  const name=(filename.split(/[\\/]/).at(-1)??'').normalize('NFC').trim().replace(/\.[a-z0-9]{1,12}$/iu,'');
  const suffix=name.match(versionSuffix);
  const base=(suffix?name.slice(0,suffix.index):name).replace(/[_.-]+/g,' ')
    .replace(/(\p{Ll})(\p{Lu})/gu,'$1 $2').replace(/\s+/g,' ').trim();
  const titleCase=phrase=>phrase.split(' ').map(word=>{
    if (!titleWord.test(word)) return word;
    const [first,...rest]=word;
    return first.toLocaleUpperCase()+rest.join('');
  }).join(' ');
  const title=titleCase(base||fallback)+(suffix?' — '+titleCase(suffix[1].replace(/[_-]+/g,' ')):'');
  return Array.from(title).slice(0,160).join('');
}
