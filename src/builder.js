import {ROOMS, EDGES} from './data.js';
import {permission, personId, visibilityOf} from './permissions.js';
import {roomEntry, selectContent, blockNeedsPreview} from './content.js';
import {viewRoom} from './audience.js';
import {containingPlaces} from './admission.js';
import {appendEntry, canonical, verifyChain} from './ledger.js';
import {validateScores} from './standing-records.js';
import {scores} from './scores.js';
import {LOOKS} from './item-style.js';
import {editableModelMaterials,makeSourcePiece,placedModelSource,sourcedRoom,uniqueHostedModelPieces} from './source-catalog.js';
import {composeBuilderRoom, prepareBuilderStructures, withBuilderRoom} from './build-projection.js';
import {builderHallIdentity, builderHallPlacementFits, materializeBuilderHall, validateBuilderHallPlacement} from './builder-hall.js';
import {materializeRecoveredBuilderHall} from './builder-hall-recovery.js';
import {BUILDER_DRAW_CEILING, BUILDER_PIECES, builderPieceCost, isBuilderStructurePiece, makeBuilderPiece, snapBuilderPosition, validateBuilderPiece} from './builder-pieces.js';
import {materializeTemplateRoom,templateRoomIdentity} from './builder-template-structure.js';
import {posedTemplatePieces,snapDraftPiece,templateFoundation,templateLayout,templateNotices,templateSpec} from './template-draft.js';
import {builderPublication, builderPublications, builderSubject, stampBuilderProvenance, submissionFor} from './builder-provenance.js';
import {AtlasRecords} from './atlas-records.js';
import {atlasActionBoundary} from './atlas-action-policy.js';
import {crossing} from './rules.js';
import {exhibitSpace} from './interior-kit.js';
import {fitModelPlacement} from './builder-model-placement.js';
import {resolveBuilderFixtures} from './builder-fixture-view.js';

export const BUILDER_STORAGE = 'living-atlas.builder.v1';
export const ROOM_BUDGET = Object.freeze({instances:80,atlasTiles:12,liveTextures:2,drawCalls:BUILDER_DRAW_CEILING,behaviors:16});
const copy = value => structuredClone(value);
const id = () => 'kit-' + crypto.randomUUID();
const same = (a,b) => canonical(a) === canonical(b);
const receiptView = receipt => ({id:'builder:'+receipt.hash, time:receipt.time, action:receipt.action, actor:receipt.actor});
const storageDefault = () => globalThis.localStorage;
const empty = () => ({drafts:{},receipts:[]});
const authoredBases = new WeakMap();
const isHall = piece=>piece.kind==='interior-shell';
const sameSource=(a,b)=>a.kind===b.kind&&a.ref?.thingId===b.ref?.thingId;
const placedSourceError=()=>new Error('That source already has a place in this draft. Move it from the inspector.');
const structureIds = receipt=>new Map((receipt?.diff.ownedPlaceVersions??[]).map(({pieceId,placeId})=>[pieceId,placeId]));

function slabOrigins(room, receipts) {
  const published=new Map(),placed=new Map();
  for(const receipt of receipts){
    if(Object.hasOwn(receipt.diff,'ownedPlaceVersions'))continue;
    for(const piece of (receipt.diff.pieces??[]).filter(isHall)){
      const {id:thingId,block,transform}=piece;
      const versionId=block?.recordVersionId;
      const versionKey=versionId?JSON.stringify([thingId,versionId]):null;
      if(versionKey&&!published.has(versionKey))published.set(versionKey,receipt);
      placed.set(thingId,{transform,from:{
        thing:{placeId:room.id,thingId,...(versionId?{versionId}:{})},
        publicationReceiptRef:receiptView(published.get(versionKey)??receipt).id,
        placementReceiptRef:receiptView(receipt).id
      }});
    }
  }
  return placed;
}

function hallPlan(base,piece,visibility,slab) {
  if(piece.kind==='template-room')return materializeTemplateRoom(base,piece,{visibility});
  const keepLegacyPosition=slab&&same(slab.transform,piece.transform);
  const materialize=keepLegacyPosition?materializeRecoveredBuilderHall:materializeBuilderHall;
  return materialize(base,piece,{visibility});
}

function checkHallPosition(room,piece,{placing=false}={}) {
  if(!isBuilderStructurePiece(piece))return;
  const {room:hall}=hallPlan(room,piece);
  if(piece.kind==='template-room'&&!builderHallPlacementFits(room,hall)) {
    throw new Error('Move the Room inside your Place so its entrance and approach fit.');
  }
  if(placing){
    if(!builderHallPlacementFits(room,hall))throw new Error('That spot is outside your Place. Choose an inside spot with room for the hall’s entrance.');
  }else validateBuilderHallPlacement(room,hall);
}

const structureIdentity=(room,piece)=>piece.kind==='template-room'?templateRoomIdentity(room,piece.id):builderHallIdentity(room,piece.id);

function placeTemplateAnchor(room,draft,piece,position,options={}) {
  const anchor=snapDraftPiece(room,draft.pieces,piece,position,options);
  if(!anchor)return false;
  piece.anchor=anchor;
  delete piece.transform;
  return true;
}

function publicContainment(roomKey,lens,rooms,host) {
  const chain = containingPlaces(roomKey,rooms,host);
  return !lens.standingInvalid && !!chain?.length && chain.every(key=>visibilityOf(rooms[key],lens)==='public');
}

function claimedRooms(starter) {
  const authored = new Map(starter.changes.filter(change=>change?.op==='create' && change.kind==='Place' && change.ref?.placeId)
    .map(change=>[change.ref.placeId,change.fields]));
  return Object.fromEntries(starter.projection.rooms.filter(room=>authored.has(room?.placeId)).map(room=>
    [room.placeId,{visibility:'hidden',...authored.get(room.placeId),id:room.placeId,parentPlaceId:room.parentPlaceId}]));
}

function placePosition(pieces) {
  const offsets = [[-3,1],[3,1],[-3,-2],[3,-2],[0,-3],[-4,4],[4,4],[0,4],[6,0],[-6,0],[0,-6],[0,6]];
  const point = offsets.find(([x,z]) => pieces.every(piece => {
    if(!piece.transform)return true;
    const [px,,pz] = piece.transform.position;
    return Math.hypot(x-px,z-pz) > 2;
  })) ?? [0,0];
  return [point[0],0,point[1]];
}

function boundedText(value, maximum, label) {
  if (typeof value !== 'string' || value.length > maximum || !value.trim()) throw new Error(label);
  return value.trim();
}

function visibleDraftPieces(pieces) {
  const models=new Set(uniqueHostedModelPieces(pieces));
  return pieces.filter(piece=>piece.kind!=='hosted-model'||models.has(piece));
}

function normalizePieces(pieces, room) {
  if (!Array.isArray(pieces) || pieces.length > 80) throw new Error('This draft has too many pieces.');
  const identifiers = new Set();
  for (const piece of pieces) {
    if(piece.anchor){delete piece.transform;delete piece.mount;delete piece.size;delete piece.unplaced;}
    validateBuilderPiece(piece,{placeId:room.id});
    if (!piece.block || piece.block.id !== piece.id || identifiers.has(piece.id)) throw new Error('A draft piece must have its own Thing.');
    piece.block.title = boundedText(piece.block.title,120,'Give the Thing a title up to 120 characters.');
    validateScores(piece.block.content);
    identifiers.add(piece.id);
  }
  return visibleDraftPieces(pieces);
}

function estimate(base, pieces) {
  const cost = Object.fromEntries(Object.keys(ROOM_BUDGET).map(key=>[key,0]));
  // Existing exhibits contribute to the same room envelope.
  for (const block of base.blocks ?? []) {
    if (!block.exhibit || !BUILDER_PIECES[block.exhibit.kind]) continue;
    const use = builderPieceCost(block.exhibit);
    for (const key of Object.keys(cost)) cost[key] += use[key];
  }
  for (const piece of pieces) {
    const use = builderPieceCost(piece);
    for (const key of Object.keys(cost)) cost[key] += use[key];
  }
  const over = Object.entries(cost).filter(([key,actual])=>actual>ROOM_BUDGET[key])
    .map(([key,actual])=>({key,actual,limit:ROOM_BUDGET[key]}));
  return {cost,limit:ROOM_BUDGET,over,valid:!over.length};
}

export class Builder {
  constructor({storage=storageDefault,onPublish=()=>{},onDraft=()=>{},atlasRecords=new AtlasRecords(storage)}={}) {
    this.storage = storage;
    this.onPublish = onPublish;
    this.onDraft = onDraft;
    this.atlasRecords = atlasRecords;
    this.base = new Map();
    this.data = empty();
    this.queue = Promise.resolve();
    this.warning = '';
    try {
      this.raw = storage()?.getItem(BUILDER_STORAGE) ?? null;
      if (this.raw) {
        const saved = JSON.parse(this.raw);
        if (saved.version!==1 || !Array.isArray(saved.receipts) || !saved.drafts || Array.isArray(saved.drafts)) throw new Error('Invalid Builder records');
        this.data = {receipts:saved.receipts,drafts:saved.drafts};
      }
    } catch {
      this.invalid = true;
      this.warning = 'Saved Builder records need recovery.';
    }
    this.ready = verifyChain(this.data.receipts).then(({valid})=>!(this.invalid ||= !valid)).catch(()=>!(this.invalid=true));
  }

  owner(roomKey,lens) {
    const room = Object.hasOwn(ROOMS,roomKey) ? ROOMS[roomKey] : null;
    if (!room?.ownerId || !room.layout || !lens || lens.isAgent || lens.preview || room.ownerId!==personId(lens)) {
      throw new Error('Build is available to the Place owner.');
    }
    if (!this.base.has(roomKey)) this.base.set(roomKey,copy(authoredBases.get(room)??room));
    return room;
  }

  published(data,roomKey,ownerId) {
    return data.receipts.filter(receipt=>receipt.actor===ownerId && receipt.diff.roomKey===roomKey && receipt.action==='build_published');
  }

  current(data,roomKey,room) {
    const version = this.published(data,roomKey,room.ownerId).at(-1);
    return data.drafts[roomKey] ?? {
      ownerId:room.ownerId, baseVersion:version?.diff.revisionId??null, pieces:version?.diff.pieces??room.templateSeedPieces??[],
      undo:[],redo:[],preview:null,proposals:[]
    };
  }

  snapshot(data,roomKey,room) {
    const head = this.published(data,roomKey,room.ownerId).at(-1);
    const edit=this.current(data,roomKey,room);
    const pieces=visibleDraftPieces(edit.pieces),basePieces=visibleDraftPieces(head?.diff.pieces??room.templateSeedPieces??[]);
    const posed=posedTemplatePieces(room,pieces),basePosed=posedTemplatePieces(room,basePieces);
    const roomChecks=pieces.filter(piece=>piece.kind==='template-room').map(piece=>{
      const plan=materializeTemplateRoom(room,piece,{visibility:'hidden'});
      const {fields}=plan.changes[0],child={...fields,id:plan.room.placeId,ownerId:room.ownerId,layout:plan.room.layout};
      const layout=templateLayout(child,this.current(data,child.id,child).pieces);
      return {id:piece.id,notices:templateNotices(layout),conflicts:layout.conflicts};
    });
    return copy({
      roomKey,ownerId:room.ownerId,title:room.title,baseVersion:edit.baseVersion,
      basePieces:basePosed.pieces,pieces:posed.pieces,preview:edit.preview,
      dirty:!same(pieces,basePieces),
      canUndo:edit.undo.length>0,canRedo:edit.redo.length>0,proposals:edit.proposals,
      template:templateFoundation(room)?{...posed.layout,notices:templateNotices(posed.layout)}:null,roomChecks
    });
  }

  open(roomKey,lens) {
    if (this.invalid) throw new Error(this.warning || 'Builder Receipts failed verification.');
    return this.snapshot(this.data,roomKey,this.owner(roomKey,lens));
  }

  list(lens) {
    if (!lens || lens.isAgent || lens.preview) return [];
    return Object.entries(ROOMS).filter(([,room])=>room.ownerId===personId(lens) && room.layout)
      .map(([roomKey,room])=>({roomKey,title:room.title,dirty:this.snapshot(this.data,roomKey,room).dirty}));
  }

  write(roomKey,operation) {
    const write = async () => {
      if (!await this.ready) throw new Error(this.warning || 'Builder Receipts failed verification.');
      const data = copy(this.data);
      const result = await operation(data);
      const serialized = JSON.stringify({version:1,...data});
      const storage = this.storage();
      if (!storage) throw new Error('Builder needs browser storage to keep this change.');
      if ((storage.getItem(BUILDER_STORAGE)??null)!==this.raw) throw new Error('Builder changed in another tab. Reload to continue.');
      const publication = result.preparePublication?.();
      storage.setItem(BUILDER_STORAGE,serialized);
      const previousDraft = this.data.drafts[roomKey]?.pieces;
      this.raw = serialized;
      this.data = data;
      publication?.apply();
      if(result.projected) {
        const base = this.base.get(roomKey)??authoredBases.get(ROOMS[roomKey]);
        if (base) authoredBases.set(result.projected,base);
        ROOMS[roomKey]=result.projected;
      }
      if (!publication && !result.projected && !same(previousDraft ?? [], data.drafts[roomKey]?.pieces ?? [])) this.onDraft(roomKey);
      return result;
    };
    const task = this.queue.then(()=>globalThis.navigator?.locks
      ? navigator.locks.request(BUILDER_STORAGE,write) : write());
    this.queue = task.catch(()=>{});
    return task;
  }

  transaction(roomKey,lens,operation) {
    return this.write(roomKey,data=>{
      const room = this.owner(roomKey,lens);
      const draft = data.drafts[roomKey] ??= copy(this.current(data,roomKey,room));
      if (draft.ownerId!==room.ownerId) throw new Error('This draft belongs to another owner.');
      return operation({data,draft,room,base:this.base.get(roomKey)});
    });
  }

  edit(roomKey,lens,transform) {
    return this.transaction(roomKey,lens,({data,draft,room})=>{
      const before = copy(draft.pieces);
      transform(draft,room);
      draft.pieces=normalizePieces(draft.pieces,room);
      if (!same(before,draft.pieces)) {
        draft.undo.push(before);
        if(draft.undo.length>20)draft.undo.shift();
        draft.redo=[];
        draft.preview=null;
      }
      return this.snapshot(data,roomKey,room);
    });
  }

  newPiece(draft,room,kind,options={}) {
    if (!['Thing','Place'].includes(BUILDER_PIECES[kind]?.recordKind)) throw new Error('Choose a furnishing from the kit.');
    const requested = options.position ?? placePosition(draft.pieces);
    const position = Array.isArray(requested) ? requested : [requested.x,0,requested.z];
    const piece = makeBuilderPiece(kind,{...options,placeId:room.id,id:id(),position:snapBuilderPosition(position)});
    piece.block??={id:piece.id,title:piece.settings.title,type:'text',importance:'core',body:piece.settings.title,
      content:scores(),backing_ref:null,sources:[]};
    if (options.label) piece.block.title = options.label;
    if(templateSpec(piece)){
      if(!templateFoundation(room))throw new Error('Enter a Room built from the foundation to use this piece’s snap points.');
      placeTemplateAnchor(room,draft,piece,position,{yaw:options.yaw});
    }
    checkHallPosition(room,piece,{placing:true});
    draft.pieces.push(piece);
    return piece;
  }

  add(roomKey,lens,kind,options) { return this.edit(roomKey,lens,(draft,room)=>this.newPiece(draft,room,kind,options)); }

  async planSource(roomKey,lens,reference,position,{origin,exact=false}={}) {
    const draft=this.open(roomKey,lens),room=this.owner(roomKey,lens);
    const piece=makeSourcePiece(room,lens,reference,{id:id(),position:position??[0,0,0]});
    if(piece.kind!=='hosted-model')return {position,adjusted:false};
    if(draft.pieces.some(other=>sameSource(other,piece)))throw placedSourceError();
    const block=placedModelSource(room,lens,piece);
    const composed=this.roomFor(roomKey,lens,draft);
    let bounds,site;
    try {
      const [{measureHostedModel},{modelPlacementGround}]=await Promise.all([
        import('./model-world.js'),import('./builder-model-ground.js'),
      ]);
      [bounds,site]=await Promise.all([measureHostedModel(block,room,lens),modelPlacementGround(roomKey,composed,lens)]);
    } catch {
      throw new Error('The Atlas couldn’t measure this model or the models already here. Try again when the sources are available.');
    }
    if(!same(draft.pieces,this.open(roomKey,lens).pieces))throw new Error('The draft changed while the Atlas checked the space. Try placing the model again.');
    const holder=Array.isArray(origin)?origin:[origin?.x,origin?.z];
    const next=fitModelPlacement({...site,bounds,requested:position,exact,
      origin:!exact&&holder.length===2&&holder.every(Number.isFinite)?holder:undefined});
    if(!next){
      if(exact)throw new Error('This model no longer fits at the proposed spot. Ask the Atlas to show a new spot.');
      const metres=new Intl.NumberFormat('en',{maximumFractionDigits:2});
      const width=metres.format(bounds.max[0]-bounds.min[0]),depth=metres.format(bounds.max[2]-bounds.min[2]);
      throw new Error(`There’s no open ground in this Place that fits this ${width} × ${depth} metre model.`);
    }
    return {position:next,adjusted:!!position&&(next[0]!==position[0]||next[2]!==position[2])};
  }

  placeSource(roomKey,lens,reference,position=null) {
    return this.edit(roomKey,lens,(draft,room)=>{
      const placed=this.prospectiveSourcePiece(room,lens,draft.pieces,reference,position);
      if(draft.pieces.some(piece=>sameSource(piece,placed))){
        if(placed.kind==='hosted-model')throw placedSourceError();
        return;
      }
      if(templateFoundation(room)&&templateSpec(placed))placeTemplateAnchor(room,draft,placed,placed.transform.position);
      draft.pieces.push(placed);
    });
  }

  previewSource(roomKey,lens,reference,position) {
    const draft=this.open(roomKey,lens),room=ROOMS[roomKey];
    const existing=makeSourcePiece(room,lens,reference,{id:id(),position:position??[0,0,0]});
    if(draft.pieces.some(piece=>sameSource(piece,existing)))throw placedSourceError();
    const piece=this.prospectiveSourcePiece(room,lens,draft.pieces,reference,position);
    if(templateFoundation(room)&&templateSpec(piece))placeTemplateAnchor(room,draft,piece,piece.transform.position);
    const posed=posedTemplatePieces(room,[...draft.pieces,piece]).pieces;
    return {draft:{...draft,pieces:posed},piece:posed.at(-1)};
  }

  prospectiveSourcePiece(room,lens,pieces,reference,position) {
    const occupied=[...pieces.flatMap(piece=>piece.transform?[piece.transform.position]:[]),
      ...(sourcedRoom(room,lens).sourcePlacements??[]).map(piece=>[piece.position[0],0,piece.position[1]])];
    let local=position;
    if(!local){
      for(let index=0;index<21;index++){
        const x=((index%3)-1)*2.9,z=-Math.floor(index/3)*2.8-1.5;
        if(occupied.every(([px,,pz])=>Math.hypot(px-x,pz-z)>1.7)){local=[x,0,z];break;}
      }
    }
    if(!local)throw new Error('Move a piece to make room on the source shelves.');
    return makeSourcePiece(room,lens,reference,{id:id(),position:local});
  }

  update(roomKey,lens,pieceId,patch) {
    return this.edit(roomKey,lens,(draft,room)=>{
      const piece = draft.pieces.find(item=>item.id===pieceId);
      if (!piece) throw new Error('Choose a piece in this draft.');
      if(piece.anchor){
        if(patch.anchor)piece.anchor=copy(patch.anchor);
        if(patch.transform?.position)placeTemplateAnchor(room,draft,piece,patch.transform.position,{...patch.snap,yaw:patch.transform.yaw});
      } else if (patch.transform) {
        const transform = {...piece.transform,...patch.transform};
        if(piece.kind!=='hosted-model') transform.position=snapBuilderPosition(transform.position);
        if(!same(piece.transform,transform))checkHallPosition(room,{...piece,transform});
        piece.transform = transform;
      }
      if(piece.kind.startsWith('hosted-')){
        if(piece.kind==='hosted-model' && Object.hasOwn(patch.settings??{},'materialColors')) {
          const {materialColors}=patch.settings;
          if(same(materialColors,piece.settings.materialColors??{})) return;
          const settings={materialColors};
          validateBuilderPiece({...piece,settings},{placeId:room.id});
          const ids = new Set(editableModelMaterials(placedModelSource(room,lens,piece)).map(slot=>slot.id));
          if(Object.keys(materialColors).some(colorId=>!ids.has(colorId))) throw new Error('Choose an editable solid-colour material from this model.');
          piece.settings=Object.keys(materialColors).length?copy(settings):{};
        }
        return;
      }
      if (patch.settings) piece.settings={...piece.settings,...patch.settings};
      if (patch.behaviors) piece.behaviors=copy(patch.behaviors);
      if (patch.block) {
        for (const key of ['title','content','body']) if (Object.hasOwn(patch.block,key)) piece.block[key]=copy(patch.block[key]);
        if(Object.hasOwn(patch.block,'style')) {
          const preset=patch.block.style?.preset;
          if(preset==null){delete piece.block.style;delete piece.block.authorLook;delete piece.block.styleControl;}
          else {
            if(!Object.hasOwn(LOOKS,preset))throw new Error('Choose a presentation preset.');
            Object.assign(piece.block,{style:{preset},authorLook:preset,styleControl:'fixed'});
          }
        }
        if (patch.block.title && piece.settings.title) piece.settings.title=patch.block.title;
        if(piece.kind==='token-link')piece.block.body={label:piece.block.title,url:piece.settings.url};
        else if (typeof piece.block.body!=='string' || piece.block.body.length>6000) throw new Error('Keep the text within 6,000 characters.');
      }
    });
  }

  remove(roomKey,lens,pieceId) {
    return this.edit(roomKey,lens,draft=>{
      const piece=draft.pieces.find(item=>item.id===pieceId);
      draft.pieces=draft.pieces.filter(item=>item.id!==pieceId&&
        !(piece?.kind==='hosted-model'&&sameSource(piece,item)));
    });
  }

  duplicate(roomKey,lens,pieceId) {
    return this.edit(roomKey,lens,(draft,room)=>{
      const original=draft.pieces.find(item=>item.id===pieceId);
      if(!original)throw new Error('Choose a piece in this draft.');
      if(original.kind==='hosted-model')throw placedSourceError();
      const piece=copy(original);
      piece.id=piece.block.id=id();
      if(!piece.kind.startsWith('hosted-'))piece.ref=BUILDER_PIECES[piece.kind].recordKind==='Place'?{placeId:room.id}:{placeId:room.id,thingId:piece.id};
      if(piece.anchor)placeTemplateAnchor(room,draft,piece,placePosition(draft.pieces),{hostId:piece.anchor.hostId,tier:piece.anchor.tier});
      else piece.transform.position=placePosition(draft.pieces);
      checkHallPosition(room,piece,{placing:true});
      draft.pieces.push(piece);
    });
  }

  undo(roomKey,lens) { return this.swap(roomKey,lens,'undo','redo'); }
  redo(roomKey,lens) { return this.swap(roomKey,lens,'redo','undo'); }
  swap(roomKey,lens,from,to) {
    return this.transaction(roomKey,lens,({data,draft,room})=>{
      if(draft[from].length) {
        draft[to].push(draft.pieces);
        draft.pieces=draft[from].pop();
        draft.preview=null;
      }
      return this.snapshot(data,roomKey,room);
    });
  }

  async propose(roomKey,lens,request) {
    const text = boundedText(request,260,'Tell the Atlas what you want to place or tune.');
    const room=this.owner(roomKey,lens);
    await this.atlasRecords.requireInitiative(lens,'build','suggest',{requested:true});
    const draft=this.open(roomKey,lens);
    const placement=/^(?:please\s+)?(?:place|add|build) (?:an? |the )?(.+?)[.!]?$/i.exec(text);
    const wanted=placement&&Object.values(BUILDER_PIECES).find(def=>['Thing','Place'].includes(def.recordKind)&&placement[1].toLowerCase()===def.label.toLowerCase());
    const tuning=/^(?:please\s+)?move (?:the )?(.+?) (left|right|forward|back)[.!]?$/i.exec(text);
    const name=tuning?.[1].toLowerCase();
    let matches=name?draft.pieces.filter(piece=>piece.block.title.toLowerCase()===name):[];
    if(name&&!matches.length)matches=draft.pieces.filter(piece=>
      BUILDER_PIECES[piece.kind]?.label.toLowerCase()===name || name==='hall'&&isHall(piece));
    if(matches.length>1)throw new Error('Several draft pieces have that name. Select the one you want to move.');
    const [piece]=matches;
    if(tuning&&!piece)throw new Error('I couldn’t match that name to a draft piece. Select the piece in the Inspector to move it.');
    if(!wanted&&!piece)throw new Error('Try “Place a bench” or “Move the bench left”.');
    const direction=tuning?.[2].toLowerCase();
    const move={left:[-1,0],right:[1,0],forward:[0,-1],back:[0,1]}[direction];
    const change=piece?{pieceId:piece.id,move}:{kind:wanted.kind};
    const summary=piece?'Move '+piece.block.title+' '+direction+' by one metre.':'Place '+wanted.label.toLowerCase()+' in the draft.';
    const proposal=await this.atlasRecords.proposeExtension(lens,{
      area:'build',action:piece?'move-piece':'place-piece',placeId:room.id,payload:change
    },text,{requested:true});
    return {id:proposal.id,text,summary,status:'pending',change,receiptId:proposal.receipt,boundary:atlasActionBoundary(proposal.value,lens)};
  }

  async request(roomKey,lens,words) {
    const proposal=await this.propose(roomKey,lens,words);
    if(proposal.boundary.ask)return {proposal};
    const draft=await this.decide(roomKey,lens,proposal.id,true,{requested:true});
    return {draft};
  }

  async decide(roomKey,lens,proposalId,keep,{requested=false}={}) {
    const room=this.owner(roomKey,lens);
    const proposal=this.atlasRecords.state(lens).proposals.find(p=>p.id===proposalId&&p.status==='proposal'&&
      p.value.kind==='extension'&&p.value.area==='build'&&p.value.placeId===room.id);
    if(!proposal)throw new Error('This proposal is no longer pending for this Place.');
    if(!keep){await this.atlasRecords.decline(lens,proposalId);return this.open(roomKey,lens);}
    await this.atlasRecords[requested?'confirmRequested':'confirm'](lens,proposalId,(value,refs)=>this.transaction(roomKey,lens,async({data,draft,room})=>{
        const change=await this.atlasRecords.verifyExtension(lens,{area:'build',action:value.action,placeId:room.id,...refs});
        draft.undo.push(copy(draft.pieces));
        if(draft.undo.length>20)draft.undo.shift();
        draft.redo=[];
        draft.preview=null;
        if(change.kind)this.newPiece(draft,room,change.kind);
        else{
          const piece=draft.pieces.find(p=>p.id===change.pieceId);
          if(!piece)throw new Error('The proposed Thing is no longer in the draft.');
          const pose=posedTemplatePieces(room,draft.pieces).pieces.find(candidate=>candidate.id===piece.id);
          const [x,y,z]=pose.transform.position,[dx,dz]=change.move;
          if(piece.anchor)placeTemplateAnchor(room,draft,piece,[x+dx,y,z+dz],{hostId:piece.anchor.hostId,tier:piece.anchor.tier});
          else piece.transform.position=snapBuilderPosition([x+dx,y,z+dz]);
          checkHallPosition(room,piece);
        }
        draft.pieces=normalizePieces(draft.pieces,room);
        const receipt=await appendEntry(data.receipts,room.ownerId,'build_proposal_accepted',{roomKey,proposalId,...refs});
        return {receiptId:receiptView(receipt).id};
    }));
    return this.open(roomKey,lens);
  }
  accept(roomKey,lens,proposalId) { return this.decide(roomKey,lens,proposalId,true); }
  reject(roomKey,lens,proposalId) { return this.decide(roomKey,lens,proposalId,false); }

  roomFor(roomKey,lens,draft=this.open(roomKey,lens)) {
    const room=this.owner(roomKey,lens);
    const base=this.base.get(roomKey);
    const pieces=normalizePieces(copy(draft.pieces),room);
    return this.composePreview(roomKey,room,base,pieces,lens);
  }

  hallVisibility(data,roomKey,room,lens) {
    const prior=new Map(this.published(data,roomKey,room.ownerId).flatMap(receipt=>
      (receipt.diff.ownedPlaceVersions??[]).map(({pieceId,visibility})=>[pieceId,visibility])));
    return pieceId=>prior.get(pieceId)??(visibilityOf(room,lens)==='public'?'public':'hidden');
  }

  composePreview(roomKey,room,base,pieces,lens) {
    const halls=pieces.filter(isBuilderStructurePiece);
    if(!halls.length)return {...composeBuilderRoom(base,pieces),draftStructures:[]};
    const visibility=this.hallVisibility(this.data,roomKey,room,lens);
    const slabs=slabOrigins(room,this.published(this.data,roomKey,room.ownerId));
    const plans=halls.map(piece=>hallPlan(base,piece,visibility(piece.id),slabs.get(piece.id)));
    const {entries,paths,roomKeys}=prepareBuilderStructures(roomKey,room,plans,{forPreview:true});
    return {...composeBuilderRoom(base,pieces,{structuralPieceIds:roomKeys}),
      draftStructures:plans.map(({pieceId})=>{
        const key=roomKeys.get(pieceId);
        return {room:entries[key],path:paths.find(path=>path.to===key),pieceId};
      })};
  }

  visitDrafts(scene,lens) {
    const drafts = new Map();
    if (this.invalid || !lens || lens.preview || lens.isAgent) return drafts;
    for (const [key,saved] of Object.entries(this.data.drafts)) {
      const room = ROOMS[key];
      if (!room || saved.ownerId !== personId(lens) || room.ownerId !== saved.ownerId ||
        scene !== (room.layout.interior?.scene ?? room.layout.scene)) continue;
      const draft = this.open(key,lens);
      if (!draft.dirty) continue;
      const published = new Map(draft.basePieces.map(piece=>[piece.id,piece]));
      const changed = new Set(draft.pieces.filter(piece=>!same(piece,published.get(piece.id)??null)).map(piece=>piece.block.id));
      const structureRefs=new Map(Object.values(ROOMS).filter(child=>child.builderStructure?.parentPlaceId===room.id)
        .map(child=>[child.builderStructure.pieceId,child.id]));
      drafts.set(key,{room:composeBuilderRoom(this.base.get(key),normalizePieces(copy(draft.pieces),room),
        {structuralPieceIds:structureRefs}),changed});
    }
    return drafts;
  }

  preview(roomKey,lens,visitorLens) {
    return this.transaction(roomKey,lens,async({data,draft,room,base})=>{
      const staged=this.composePreview(roomKey,room,base,normalizePieces(copy(draft.pieces),room),lens);
      const checks=this.inspect(roomKey,staged,visitorLens);
      const receipt=await appendEntry(data.receipts,room.ownerId,'build_previewed',{roomKey,baseVersion:draft.baseVersion,checks});
      draft.preview=receiptView(receipt);
      return {checks,receipt:draft.preview};
    });
  }

  inspect(roomKey,staged,visitorLens) {
    const targetLens={...visitorLens,preview:true};
    return withBuilderRoom(roomKey,staged,()=>{
      const entry=roomEntry(roomKey,targetLens,EDGES);
      const canEnter=entry.state!=='hidden'&&entry.state!=='private'&&!entry.admission?.blocked&&!!entry.rights?.canEnter&&entry.type!=='window';
      const view=sourcedRoom(viewRoom(staged,targetLens),targetLens);
      const direct=new Set((exhibitSpace(view).components??[]).map(piece=>piece.block));
      const feedIds=new Set((view.sourcePlacements??[]).filter(piece=>['alcove','plinth'].includes(piece.kind)).map(piece=>piece.blockId));
      for(const block of view.blocks)if(block.state==='ready'&&feedIds.has(block.id))direct.add(block.id);
      const assigned=new Set([...direct,...(view.builderFixtures??[]).map(piece=>piece.block)]);
      const selection=canEnter?selectContent(view,targetLens):null;
      const readable=(selection?.blocks??[]).filter(block=>assigned.has(block.id)&&!block.filtered&&
        !blockNeedsPreview(block,view,targetLens,{approved:true}));
      const fixtures=new Set(resolveBuilderFixtures(view,new Map(readable.map(block=>[block.id,block])),
        {cascade:selection?.cascade}).map(({piece})=>piece.block));
      const shown=readable.filter(block=>direct.has(block.id)||fixtures.has(block.id)).map(block=>block.id);
      const structures=staged.draftStructures??[];
      if(canEnter&&structures.length){
        const catalog={...ROOMS,...Object.fromEntries(structures.map(({path,room})=>[path.to,room]))};
        for(const {pieceId,path} of structures){
          const gate=crossing(path,targetLens,catalog);
          if(gate.state!=='hidden'&&gate.rights?.canLook)shown.push(pieceId);
        }
      }
      return {canEnter,description:entry.admission?.description??(canEnter?'Entry is available for this Lens.':'Entry is unavailable for this Lens.'),
        shown,withheld:[...assigned,...structures.map(structure=>structure.pieceId)].filter(id=>!shown.includes(id)),reasons:entry.reasons??[]};
    });
  }

  budget(roomKey,lens) {
    const room=this.owner(roomKey,lens);
    return estimate(this.base.get(roomKey),visibleDraftPieces(this.current(this.data,roomKey,room).pieces));
  }

  history(roomKey,lens) {
    const room=this.owner(roomKey,lens);
    return this.published(this.data,roomKey,room.ownerId).toReversed()
      .map(receipt=>({revisionId:receipt.diff.revisionId,receipt:receiptView(receipt),pieces:copy(receipt.diff.pieces)}));
  }

  restore(roomKey,lens,revisionId) {
    return this.edit(roomKey,lens,(draft,room)=>{
      const revision=this.published(this.data,roomKey,room.ownerId).find(r=>r.diff.revisionId===revisionId);
      if (!revision) throw new Error('That published version is unavailable.');
      draft.pieces=copy(revision.diff.pieces);
    });
  }

  preparePublication(data,roomKey,room,base,receipt,pieces,lens,{validatePlacement=false}={}) {
    const halls=pieces.filter(isBuilderStructurePiece);
    const previous=this.published(data,roomKey,room.ownerId);
    const slabs=slabOrigins(room,previous);
    const visibility=this.hallVisibility(data,roomKey,room,lens);
    const publishedStructures=receipt.diff.ownedPlaceVersions??halls.map(piece=>({
      ...structureIdentity(room.id,piece),pieceId:piece.id,visibility:visibility(piece.id),
      versionId:piece.block.recordVersionId??receipt.diff.revisionId+'/'+piece.id
    }));
    const records=new Map(publishedStructures.map(record=>[record.pieceId,record]));
    const structures=(halls.length||Object.values(ROOMS).some(child=>child.builderStructure?.parentPlaceId===room.id))
      ? prepareBuilderStructures(roomKey,room,halls.map(piece=>{
        const plan=hallPlan(base,piece,records.get(piece.id)?.visibility,slabs.get(piece.id));
        if(validatePlacement)validateBuilderHallPlacement(base,plan.room);
        return plan;
      })) : null;
    const children=new Map();
    if(structures) {
      for(const record of publishedStructures) {
        const {placeId,pathId,versionId,pieceId}=record;
        const entrance=structures.paths.find(path=>path.id===pathId&&path.to===placeId);
        if(structures.roomKeys.get(pieceId)!==placeId||!entrance) {
          throw new Error('The Exhibit hall’s saved Place or Path has changed.');
        }
        const child=structures.entries[placeId];
        child.recordVersionId=versionId;
        child.standing.declarationRef=receiptView(receipt).id;
        entrance.provenanceRef=receiptView(receipt).id;
        const recoveredFrom=slabs.get(pieceId)?.from;
        if(recoveredFrom){
          child.builderStructure.recoveredFrom=recoveredFrom;
          child.builderStructure.recoveredVersionId=recoveredFrom.thing.versionId??versionId;
          if(child.builderStructure.recoveredVersionId===versionId)child.standing.declarationRef=recoveredFrom.publicationReceiptRef;
        }
        const childBase=stampBuilderProvenance(placeId,child,data.receipts);
        const head=this.published(data,placeId,child.ownerId).at(-1);
        if(validatePlacement&&templateFoundation(childBase)&&[this.current(data,placeId,childBase).pieces,head?.diff.pieces??[]]
              .some(contents=>templateLayout(childBase,contents).conflicts.length)) {
          throw new Error('This Room size leaves pieces without room. Move them or choose a larger Room.');
        }
        structures.entries[placeId]=head?stampBuilderProvenance(placeId,composeBuilderRoom(childBase,head.diff.pieces,
          {recordVersionId:head.diff.revisionId,structuralPieceIds:structureIds(head)}),data.receipts):
          childBase.templateSeedPieces?composeBuilderRoom(childBase,childBase.templateSeedPieces):childBase;
        children.set(placeId,childBase);
      }
      if(children.size!==structures.roomKeys.size)throw new Error('A saved Exhibit hall is missing its Place record.');
    }
    const projected=stampBuilderProvenance(roomKey,composeBuilderRoom(base,pieces,{
      recordVersionId:receipt.diff.revisionId,structuralPieceIds:structures?.roomKeys
    }),data.receipts);
    return {childKeys:children.keys(),apply:()=>{
      structures?.apply();
      for(const [key,childBase] of children){
        this.base.set(key,childBase);
        authoredBases.set(ROOMS[key],childBase);
      }
      authoredBases.set(projected,base);
      ROOMS[roomKey]=projected;
    }};
  }

  async publish(roomKey,lens) {
    const result=await this.transaction(roomKey,lens,async({data,draft,room,base})=>{
      const head=this.published(data,roomKey,room.ownerId).at(-1);
      if ((head?.diff.revisionId??null)!==draft.baseVersion) throw new Error('The live version changed. Open the latest draft.');
      if (!draft.preview) throw new Error('Preview the current draft before publishing.');
      const pieces=normalizePieces(copy(draft.pieces),room);
      if(templateLayout(room,pieces).conflicts.length)throw new Error('Some pieces need more room. Review their anchors before publishing.');
      if (same(pieces,visibleDraftPieces(head?.diff.pieces??room.templateSeedPieces??[]))) throw new Error('There are no draft changes to publish.');
      const budget=estimate(base,pieces);
      if (!budget.valid) throw new Error('Room budget exceeded. '+budget.over.map(use=>use.key+' '+use.actual+'/'+use.limit).join(', '));
      const revisionId=id();
      const retained = new Map((head?.diff.pieces??[]).map(piece=>[piece.id,piece]));
      const authored = pieces.filter(piece=>!piece.kind.startsWith('hosted-'));
      for(const piece of authored){
        const previous=retained.get(piece.id);
        const {recordVersionId, ...material}=piece.block;
        const {recordVersionId:priorVersion, ...priorMaterial}=previous?.block??{};
        const keep=previous&&same(material,priorMaterial)&&same(piece.settings,previous.settings)&&same(piece.behaviors,previous.behaviors);
        piece.block.recordVersionId=keep ? priorVersion : revisionId+'/'+piece.id;
      }
      const hallVisibility=this.hallVisibility(data,roomKey,room,lens);
      const receipt=await appendEntry(data.receipts,room.ownerId,'build_published',{
        roomKey,revisionId,priorRevisionId:draft.baseVersion,previewReceiptId:draft.preview.id,pieces,
        ownedRecordVersions:authored.filter(piece=>!isBuilderStructurePiece(piece)).map(piece=>({placeId:room.id,thingId:piece.id,versionId:piece.block.recordVersionId})),
        ownedPlaceVersions:authored.filter(isBuilderStructurePiece).map(piece=>({
          ...structureIdentity(room.id,piece),pieceId:piece.id,versionId:piece.block.recordVersionId,
          visibility:hallVisibility(piece.id)
        }))
      });
      Object.assign(draft,{baseVersion:revisionId,pieces,undo:[],redo:[],preview:null});
      return {receipt:receiptView(receipt),draft:this.snapshot(data,roomKey,room),
        preparePublication:()=>this.preparePublication(data,roomKey,room,base,receipt,pieces,lens,{validatePlacement:true})};
    });
    this.onPublish(roomKey);
    return {receipt:result.receipt,draft:result.draft};
  }

  vouchTarget(roomKey,lens,thingId,receipts) {
    const room = Object.hasOwn(ROOMS,roomKey) ? ROOMS[roomKey] : null;
    const actor = lens?.profileId??lens?.id;
    if (!room?.ownerId || !lens || lens.preview || lens.isAgent || typeof actor!=='string' || !actor ||
      lens.identity?.backing!=='verified' || !['real','pseudonym'].includes(lens.identity.display)) {
      throw new Error('A named or pseudonymous verified person can vouch.');
    }
    const rights = permission(room,lens);
    const gate = roomEntry(roomKey,lens,EDGES);
    if (rights.visibility!=='public' || !rights.canLook ||
      gate.state==='hidden' || gate.state==='private' || gate.admission?.blocked ||
      (thingId==null && (!rights.canEnter || gate.type==='window'))) {
      throw new Error('You can only vouch for a public record you can read or enter.');
    }
    const view = viewRoom(room,lens);
    const node = thingId==null ? room : selectContent(view,lens).blocks.find(block=>
      block.id===thingId && !block.filtered && !blockNeedsPreview(block,view,lens));
    if (!node) throw new Error('That Thing is unavailable in your view.');
    if (actor===room.ownerId || actor===node.ownerId) throw new Error('An independent person must vouch for this record.');
    const target = builderSubject(room,node);
    const publication = builderPublication(target,builderPublications(roomKey,room,receipts));
    if (!publication) {
      throw new Error('There is no Builder publication Receipt for this version.');
    }
    return {room,target,actor,publication};
  }

  async vouch(roomKey,lens,{thingId=null}={}) {
    const result = await this.write(roomKey,async data=>{
      const {target,actor,publication} = this.vouchTarget(roomKey,lens,thingId,data.receipts);
      const publicationReceiptRef = receiptView(publication).id;
      const prior = submissionFor(target,actor,publicationReceiptRef,data.receipts);
      if (prior) return {receipt:receiptView(prior),target};
      const receipt = await appendEntry(data.receipts,actor,'build_vouched',
        {target,publicationReceiptRef});
      const current = this.vouchTarget(roomKey,lens,thingId,data.receipts);
      if (!same(current.target,target)) throw new Error('The published record changed. Review the current version.');
      return {receipt:receiptView(receipt),target,projected:stampBuilderProvenance(roomKey,current.room,data.receipts)};
    });
    if (result.projected) this.onPublish(roomKey);
    return {receipt:result.receipt,target:result.target};
  }

  async recover(lens,{arrivalRecords,loadArrivalSeed}={}) {
    if (!lens || lens.preview || !await this.ready) return;
    await this.loadPublicClaims(lens,arrivalRecords,loadArrivalSeed);
    const keys=new Set(Object.keys(ROOMS));
    for (const roomKey of keys) {
      const room=ROOMS[roomKey];
      if(!room)continue;
      if (!room.ownerId || !room.layout) continue;
      const head = this.published(this.data,roomKey,room.ownerId).at(-1);
      if (!head) continue;
      const owner = !lens.isAgent && room.ownerId===personId(lens);
      const base = this.base.get(roomKey)??authoredBases.get(room)??room;
      const incoming = EDGES.find(edge=>edge.to===roomKey);
      if (!owner && !publicContainment(roomKey,lens,ROOMS,incoming?.host)) {
        if (base!==room && room.recordVersionId===head.diff.revisionId) ROOMS[roomKey]=copy(base);
        continue;
      }
      if (!this.base.has(roomKey)) this.base.set(roomKey,copy(base));
      const pieces = normalizePieces(copy(head.diff.pieces),room);
      const projection=this.preparePublication(this.data,roomKey,room,base,head,pieces,lens);
      projection.apply();
      for(const key of projection.childKeys) keys.add(key);
    }
  }

  async loadPublicClaims(lens,arrivalRecords,loadArrivalSeed) {
    if (!arrivalRecords || typeof loadArrivalSeed!=='function' || !await Promise.resolve(arrivalRecords.ready).catch(()=>false) ||
      !Array.isArray(arrivalRecords.data?.starters) || !Array.isArray(arrivalRecords.data?.receipts)) return;
    for (const starter of arrivalRecords.data.starters) {
      const root = starter?.projection?.rootPlaceId;
      if (!root || Object.hasOwn(ROOMS,root) || !Array.isArray(starter.changes) || !Array.isArray(starter.projection.rooms) ||
        !arrivalRecords.data.receipts.some(receipt=>
        receipt.action==='starter_claimed_local' && receipt.actor===starter.holderId &&
        receipt.diff.draftId===starter.id && receipt.diff.rootPlaceId===root)) continue;
      const rooms = claimedRooms(starter);
      const eligible = Object.keys(rooms).some(roomKey=>
        this.published(this.data,roomKey,starter.holderId).length && publicContainment(roomKey,lens,rooms));
      if (!eligible) continue;
      try {
        // Use Arrival's verified claim with its ordinary registration path.
        // The visitor pass below overlays only currently public Builder heads.
        loadArrivalSeed(starter);
      } catch {
        this.warning ||= 'A saved public Place could not be restored.';
      }
    }
  }
}
