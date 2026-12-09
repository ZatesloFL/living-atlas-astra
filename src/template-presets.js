import {ROOM_PROPORTIONS, STALL_DEFAULTS} from './template-room.js';

const floor=(wall,offset,inset)=>({posture:'floor',wall,offset,...(inset===undefined?{}:{inset})});
const centre=(x,z,yaw=0)=>({posture:'floor',offset:[x,z],yaw});
const wall=(face,along,height)=>({posture:'wall',wall:face,along,height});
const atop=(hostId,offset)=>({posture:'surface',hostId,offset});
const piece=(id,kind,anchor,settings)=>({id,kind,anchor,settings});
const anchor=(kind,position)=>({kind,anchor:position});
const entryFrame=(archetype,colour,nameplate)=>({title:nameplate,archetype,colour,nameplate,state:'Open'});

function roomPreset(id,title,posture,proportions,palette,lighting,windows,{pieces,anchors,routes=[],entry}) {
  const {archetype:entryArchetype,colour:entryColour,nameplate:entryNameplate,state:entryState}=entry;
  return {id,title,posture,kind:'template-room',
    room:{proportions,...ROOM_PROPORTIONS[proportions],entryOffset:0,palette,lighting,windows,
      entryArchetype,entryColour,entryNameplate,entryState},
    pieces,anchors,routes};
}

export const TEMPLATE_PRESETS = Object.freeze({
  'reading-room':roomPreset('reading-room','The Reading Room','Welcome','Cozy','Linen','Hearth',[
    {style:'Arched',wall:'back',along:.65},
  ],{
    entry:entryFrame('Arch','#9b7652','Reading Room'),
    pieces:[
      piece('table','surface',centre(.43,-.44),{title:'Coffee Surface',height:'Coffee',width:.86,depth:.54}),
      piece('shelf','shelf',floor('left',-.77),{title:'Reading shelf',tiers:3,width:1.05,material:'Pine'}),
    ],
    anchors:[anchor('ledger',atop('table',[.22,0])),anchor('inbox-crate',floor('right',-.89)),
      anchor('companion-book',atop('table',[-.22,0]))],
  }),
  'open-studio':roomPreset('open-studio','The Open Studio','Work','Open','Sage','Daylight',[
    {style:'Tall',wall:'left',along:.73}, {style:'Tall',wall:'back',along:.75},
    {style:'Skylight',wall:'roof',along:.58,across:.38},
  ],{
    entry:entryFrame('Wood Door','#6f806b','Open Studio'),
    pieces:[
      piece('board','pinboard',wall('left',.29,1.46),{title:'Project board',width:2.35,backing:'Linen',layout:'Freeform'}),
      piece('desk','surface',centre(.7,-.75),{title:'Desk Surface',height:'Desk',width:1.6,depth:.76}),
      piece('shelf','shelf',floor('back',-2.76),{title:'Project shelf',tiers:4,width:1.65,material:'Pine'}),
    ],
    anchors:[anchor('inbox-crate',floor('right',-.8)),anchor('ledger',atop('desk',[.54,0])),
      anchor('lantern',atop('desk',[-.54,0]))],
  }),
  'front-room':roomPreset('front-room','The Front Room','Show','Standard','Terracotta','Gallery',[
    {style:'Wide',wall:'right',along:.5},
  ],{
    entry:entryFrame('Arch','#a85f43','Front Room'),
    pieces:[
      piece('counter','surface',centre(0,-.65),{title:'Counter Surface',height:'Counter',width:1.45,depth:.7}),
      piece('board-left','pinboard',wall('back',.2,1.43),{title:'What is here',width:1.25,backing:'Cork',layout:'Grid'}),
      piece('board-right','pinboard',wall('back',.8,1.43),{title:'What is new',width:1.25,backing:'Cork',layout:'Grid'}),
    ],
    anchors:[anchor('ledger',atop('counter',[.46,0])),anchor('figure',floor('left',.85))],
    routes:[{id:'back-storage',anchor:wall('back',.5,0),settings:entryFrame('Curtain','#a85f43','Back storage'),
      roomPreset:'archive'}],
  }),
  archive:roomPreset('archive','The Archive','Keep','Cozy','Slate','Evening',[],{
    entry:entryFrame('Wood Door','#687984','Archive'),
    pieces:[
      ...[-1.1,0,1.1].map((offset,index)=>piece('shelf-'+(index+1),'shelf',floor('back',offset),{
        title:'Archive shelf '+(index+1),tiers:5,width:.95,material:'Walnut',layout:'Cubby',
      })),
      piece('table','surface',floor('left',.08),{title:'Sorting Surface',height:'Desk',width:.84,depth:.57}),
    ],
    anchors:[anchor('ledger',atop('table',[.21,0])),anchor('inbox-crate',atop('table',[-.21,0])),
      anchor('lantern',floor('right',.26))],
  }),
  stall:{id:'stall',title:'The Stall',posture:'Show',kind:'stall',
    settings:{...STALL_DEFAULTS,signboard:'The Stall'}},
});
