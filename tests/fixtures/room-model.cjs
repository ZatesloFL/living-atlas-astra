// Original synthetic metre-scale room for browser acceptance. The geometry
// uses one mesh with a real aperture, and its pivot is at the floor centre.
const dimensions = {width:9.95, depth:8.48, height:5.73};
const doorway = {width:1.3, height:2.5, sill:.12};

function roomModelBytes() {
  const positions=[], normals=[], indices=[];
  function box(x0,y0,z0,x1,y1,z1) {
    const faces = [
      [[0,0,1],[[x0,y0,z1],[x1,y0,z1],[x1,y1,z1],[x0,y1,z1]]],
      [[0,0,-1],[[x1,y0,z0],[x0,y0,z0],[x0,y1,z0],[x1,y1,z0]]],
      [[1,0,0],[[x1,y0,z1],[x1,y0,z0],[x1,y1,z0],[x1,y1,z1]]],
      [[-1,0,0],[[x0,y0,z0],[x0,y0,z1],[x0,y1,z1],[x0,y1,z0]]],
      [[0,1,0],[[x0,y1,z1],[x1,y1,z1],[x1,y1,z0],[x0,y1,z0]]],
      [[0,-1,0],[[x0,y0,z0],[x1,y0,z0],[x1,y0,z1],[x0,y0,z1]]],
    ];
    for (const [normal,corners] of faces) {
      const start=positions.length/3;
      for (const corner of corners) { positions.push(...corner); normals.push(...normal); }
      indices.push(start,start+1,start+2,start,start+2,start+3);
    }
  }
  const x=dimensions.width/2,z=dimensions.depth/2,h=dimensions.height,wall=.16;
  const gap=doorway.width/2,sill=doorway.sill,lintel=sill+doorway.height;
  box(-x,0,-z,x,sill,z);
  box(-x,h-wall,-z,x,h,z);
  box(-x,sill,-z,-x+wall,h-wall,z);
  box(x-wall,sill,-z,x,h-wall,z);
  box(-x+wall,sill,-z,x-wall,h-wall,-z+wall);
  box(-x+wall,sill,z-wall,-gap,h-wall,z);
  box(gap,sill,z-wall,x-wall,h-wall,z);
  box(-gap,lintel,z-wall,gap,h-wall,z);

  const posBytes=positions.length*4,normBytes=normals.length*4,indexBytes=indices.length*2;
  const bin=Buffer.alloc(posBytes+normBytes+indexBytes);
  positions.forEach((number,index)=>bin.writeFloatLE(number,index*4));
  normals.forEach((number,index)=>bin.writeFloatLE(number,posBytes+index*4));
  indices.forEach((number,index)=>bin.writeUInt16LE(number,posBytes+normBytes+index*2));
  const count=positions.length/3;
  const document={
    asset:{version:'2.0',generator:'Living Atlas synthetic room fixture'},scene:0,
    scenes:[{nodes:[0]}],nodes:[{name:'Room at metre scale',mesh:0}],
    meshes:[{primitives:[{attributes:{POSITION:0,NORMAL:1},indices:2,material:0}]}],
    materials:[{pbrMetallicRoughness:{baseColorFactor:[.68,.37,.16,1],metallicFactor:0,roughnessFactor:.85}}],
    buffers:[{byteLength:bin.length}],
    bufferViews:[
      {buffer:0,byteLength:posBytes,target:34962},
      {buffer:0,byteOffset:posBytes,byteLength:normBytes,target:34962},
      {buffer:0,byteOffset:posBytes+normBytes,byteLength:indexBytes,target:34963},
    ],
    accessors:[
      {bufferView:0,componentType:5126,count,type:'VEC3',min:[-x,0,-z].map(Math.fround),max:[x,h,z].map(Math.fround)},
      {bufferView:1,componentType:5126,count,type:'VEC3'},
      {bufferView:2,componentType:5123,count:indices.length,type:'SCALAR'},
    ],
  };
  const text=Buffer.from(JSON.stringify(document));
  const json=Buffer.alloc(Math.ceil(text.length/4)*4,0x20);
  text.copy(json);
  const headers=Buffer.alloc(20),binHeader=Buffer.alloc(8);
  headers.write('glTF',0);headers.writeUInt32LE(2,4);headers.writeUInt32LE(28+json.length+bin.length,8);
  headers.writeUInt32LE(json.length,12);headers.write('JSON',16);
  binHeader.writeUInt32LE(bin.length,0);binHeader.write('BIN\0',4);
  return Buffer.concat([headers,json,binHeader,bin]);
}

module.exports={roomModelBytes,dimensions,doorway};
