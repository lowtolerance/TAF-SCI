import test from 'node:test'
import assert from 'node:assert/strict'
import {Adventure,archive,room,cel,costume} from './adventure.mjs'
import {route} from './navigation.mjs'
import {Bitmap} from '@lowtolerance/taf'

const le=n=>[n&255,n>>8&255]
const long=n=>[...le(n),...le(n>>>16)]
function block(name,...parts) {
  const b=Buffer.concat(parts.map(p=>Buffer.from(p)))
  return Buffer.concat([Buffer.from(name),Buffer.from(long(b.length+8).reverse()),b])
}
function graphic(codec=28) {
  const strip=[codec,1,...Array(200).fill(0)]
  return block('SMAP',Array.from({length:40},(_,i)=>long(168+i*strip.length)).flat(),
    Array(40).fill(strip).flat())
}
function suit() {
  const b=Buffer.alloc(110)
  b[1]=0xd8
  b[3]=2;b[4]=3
  const ptr=(p,x)=>b.writeUInt16LE(x+6,p)
  ptr(18,60);ptr(20,62);ptr(52,54)
  b.writeUInt16LE(0x8000,54);b[58]=1
  b[61]=1
  ptr(62,66);ptr(64,80)
  for(const p of [66,80]){
    b.writeUInt16LE(4,p);b.writeUInt16LE(3,p+2)
    b.writeInt16LE(-2,p+4);b.writeInt16LE(-3,p+6)
    b[p+12]=p===66?0x1c:0x2c
  }
  return block('COST',b)
}
const rect=(x,y,r,b)=>[[x,y],[r,y],[r,b],[x,b]]
const boxes=[rect(0,0,10,30),rect(10,25,20,30),rect(20,0,30,30)]
function files() {
  const box=block('BOXD',[3],boxes.flatMap(b=>[...b.flat().flatMap(le),0,0,255,0]))
  const r=block('ROOM',block('RMHD',[...le(320),...le(200),0,0]),
    block('CLUT',[0,0,0,0,0,200,255,0,0,0,255,0],Buffer.alloc(756)),
    block('RMIM',block('IM00',graphic())),box)
  const main=block('SCRP',[0,1,123,0,1,0,5,0,10,0,1,127,0,1,157,197,0,1,157,76,
    0,1,0,25,0,10,126,0,2,0,77,0,1,95,108,0,5,66,5,101])
  const sub=block('SCRP',[3,0,64,108,66,6,101])
  const disk=block('LECF',block('LOFF',[1,1,...long(30)]),block('LFLF',r,main,sub,suit()))
  const idx=Buffer.concat([block('DSCR',[3,0,0,1,1,...long(0),...long(r.length),...long(r.length+main.length)]),
    block('DCOS',[2,0,0,1,...long(0),...long(r.length+main.length+sub.length)])])
  return [idx,disk]
}
for(const key of [0,105]) test('indexed archive, movement, costume and resume key '+key,()=>{
  const [idx,disk]=files().map(b=>b.map(v=>v^key))
  const pack=archive(idx,[disk],{version:6,id:'bridge'})
  const v=new Adventure(pack)
  v.tick()
  assert.equal(v.tasks.length,1)
  assert.deepEqual(v.tasks[0].stack,[77])
  assert.equal(v.frame().pixels[9*320+5],0xf800)
  const restored=Adventure.restore(pack,v.save())
  let furthest=0
  for(let i=0;i<30;i++) {
    v.tick();restored.tick()
    furthest=Math.max(furthest,v.actor(1).y)
    if(v.time===4) assert.ok(v.frame().pixels.includes(0x7e0))
  }
  assert.ok(furthest>=25)
  assert.equal(v.actor(1).x,25)
  assert.equal(v.actor(1).y,10)
  assert.equal(v.globals[5],5)
  assert.equal(v.globals[6],77)
  assert.equal(v.tasks.length,0)
  assert.equal(restored.save(),v.save())
  const cells=Bitmap({frame:v.frame()}).props.children({cols:80,rows:25}).props.frame
  assert.ok(new Set(cells.fg).size>1)
})
test('unreachable and out of bounds',()=>{
  assert.equal(route([boxes[0],boxes[2]],{x:5,y:4},{x:21,y:3}),null)
  assert.equal(route(boxes,{x:5,y:4},{x:320,y:3}),null)
})
test('compressed strip variants and 32 color limb',()=>{
  for(const codec of [14,28,38,48,68,88,108,128]) assert.ok(room(graphic(codec)).every(n=>n===1))
  assert.equal(cel(1,2,[250],Array.from({length:32},(_,i)=>i)).pixels[1],31)
})
test('reject corruption',()=>{
  const [idx,disk]=files()
  assert.throws(()=>archive(idx,[disk.subarray(0,-1)],{id:'bad',version:6}))
  assert.throws(()=>costume(suit().subarray(0,25)))
  assert.throws(()=>room(graphic(99)))
  const bad=graphic();bad.fill(255,170,370)
  assert.throws(()=>room(bad))
})
test('v5 starts a separate script with private local arguments',()=>{
  const [idx,disk]=files()
  const p=archive(idx,[disk],{id:'v5',version:5})
  p.resource=block('SCRP',[114,1,10,2,0,44,0,255,128,70,4,0,0])
  p.programs.set(2,Uint8Array.of(128,154,3,0,0,64,0))
  const v=new Adventure(p)
  v.tick()
  assert.equal(v.scene,1)
  assert.equal(v.tasks[0].locals[0],44)
  assert.equal(v.locals[0],0)
  v.tick()
  assert.equal(v.globals[3],44)
  assert.equal(v.globals[4],1)
})
test('basic strip explicit color, delta and direction change',()=>{
  const bits=[1,0,1,0,1,0,1,1,0,1,1,1]
  const strip=[24,2,...Array(202).fill(0)]
  bits.forEach((b,i)=>strip[2+(i>>3)]|=b<<(i%8))
  const pixels=room(block('SMAP',Array.from({length:40},(_,i)=>long(168+i*strip.length)).flat(),Array(40).fill(strip).flat()))
  assert.deepEqual([...pixels.slice(0,5)],[2,5,4,5,5])
})
import {openGame} from './resources.mjs'
test('filename discovery and missing volume checks',()=>{
  const [idx,disk]=files()
  for(const ext of ['00','la']) {
    const fileSet=new Map([['Dock.'+ext+'0',idx],['DOCK.'+ext+'1',disk]])
    const p=openGame(fileSet,{id:'dock',version:6})
    assert.equal(p.programs.size,2)
    fileSet.set('Dock.'+ext+'3',disk)
    assert.throws(()=>openGame(fileSet,{id:'dock',version:6}),/Missing disk/)
  }
})
test('COST layered limbs, nonlooping command and mirrored pose',()=>{
  const b=suit()
  b[9]=0x58
  b.writeUInt16LE(68,8+22)
  b.writeUInt16LE(0xc000,8+54)
  b[8+58]=129
  b.writeUInt16LE(1,8+59)
  b[8+61]=0
  b.writeUInt16LE(100,8+18)
  b[8+94]=0;b[8+95]=1
  const layers=costume(b).pose(0,2)
  assert.equal(layers.length,2)
  assert.equal(layers[0].mirror,true)
  assert.equal(layers[0].f.pixels[0],3)
  assert.equal(layers[1].f.pixels[0],3)
})

import {plane} from './resources.mjs'
test('vertical runs and local palette compression',()=>{
  const decode=bytes=>room(block('SMAP',long(12),bytes),8,2)
  assert.deepEqual([...decode([2,1,4,13,9])],[4,9,9,9,9,9,9,9,4,9,9,9,9,9,9,9])
  assert.deepEqual([...decode([4,2,4,8,0,1,15,9])],[4,9,9,9,9,9,9,9,8,9,9,9,9,9,9,9])
  assert.throws(()=>decode([2,16,3]))
})
test('camera moves through a wide archive with foreground masking and delay',()=>{
  const width=640
  const image=block('SMAP',Array.from({length:80},(_,i)=>long(328+i*1601)).flat(),
    ...Array.from({length:80},(_,i)=>[1,...Array(1600).fill(i<40?1:2)]))
  const offsets=Array(160).fill(0)
  offsets[90]=168
  const mask=block('ZP01',offsets,[255,128,201,128])
  const box=block('BOXD',[1,...rect(0,0,639,199).flat().flatMap(le),1,0,255,0])
  const r=block('ROOM',block('RMHD',[...le(width),...le(200),0,0]),block('RMIM',block('IM00',image,mask)),box)
  const boot=block('SCRP',[0,1,123,1,...le(480),120,0,1,177,0,9,66,7,101])
  const idx=block('DSCR',[2,0,0,1,...long(0),...long(r.length)])
  const disk=block('LECF',block('LOFF',[1,1,...long(30)]),block('LFLF',r,boot))
  const pack=archive(idx,[disk],{version:6,id:'long'})
  pack.palette=[0,11,22,33]
  pack.costumes.set(1,[{width:2,height:1,pixels:[3,3]}])
  const v=new Adventure(pack)
  v.tick()
  assert.equal(v.camera.x,8)
  const a=v.actor(1)
  Object.assign(a,{room:1,x:361,y:10,costume:1})
  for(let n=1;n<10;n++) v.tick()
  const copy=Adventure.restore(pack,v.save())
  for(let n=10;n<40;n++){
    copy.tick();v.tick()
    if(n===29) assert.equal(v.globals[7],0)
    if(n===30) assert.equal(v.globals[7],9)
    assert.equal(v.camera.x,copy.camera.x)
    const pos=3200+360-v.camera.x
    assert.deepEqual([...v.frame().pixels.slice(pos,pos+2)],[22,33])
  }
  assert.equal(v.camera.x,320)
  assert.equal(v.save(),copy.save())
  assert.ok(v.walk(a,580,180))
  for(let i=0;i<200;i++) v.tick()
  assert.equal(a.x,580)
  assert.equal(a.y,180)
})
test('mask literal and invalid runs',()=>{
  assert.deepEqual([...plane(block('ZP01',le(10),[2,1,8]),8,2)],[1,8])
  assert.throws(()=>plane(block('ZP01',le(10),[0]),8,2))
})
test('sleeping child leaves parent runnable across a save',()=>{
  const [idx,disk]=files(),pack=archive(idx,[disk],{version:6,id:'delay'})
  pack.programs.set(2,Uint8Array.of(0,6,176,0,9,66,6,101))
  const v=new Adventure(pack)
  v.tick();v.tick()
  assert.equal(v.globals[5],5)
  const w=Adventure.restore(pack,v.save())
  w.tick()
  assert.equal(w.globals[6],0)
  w.tick()
  assert.equal(w.globals[6],9)
})
test('v5 three-byte delay resumes at the expected tick',()=>{
  const [idx,disk]=files(),p=archive(idx,[disk],{version:5,id:'delay5'})
  p.resource=block('SCRP',[46,4,0,0,70,1,0,0])
  const v=new Adventure(p)
  v.tick();v.tick()
  assert.equal(v.globals[1],0)
  v.tick()
  assert.equal(v.globals[1],1)
})
test('talk track replaces only its own limb and returns to standing',()=>{
  const [idx,disk]=files(),p=archive(idx,[disk],{version:6,id:'talk'})
  const costume=p.costumes.get(1)
  const [base]=costume.animations.get(0)
  costume.animations.set(12,[{...base,seq:[0]}])
  costume.animations.set(16,[{...base,l:1,seq:[1]}])
  const multi=suit()
  multi.writeUInt16LE(68,8+22)
  const rig=decodeRig(multi)
  rig.animations.set(12,costume.animations.get(12))
  rig.animations.set(16,costume.animations.get(16))
  assert.equal(rig.pose(16,0,12).length,2)
  p.costumes.set(1,rig)
  const v=new Adventure(p)
  v.load(1)
  Object.assign(v.actor(1),{x:5,y:10,room:1,costume:1})
  v.speech={id:1,text:'Hi',until:1}
  assert.equal(v.frame().pixels[9*320+5],0x7e0)
  v.speech=null
  assert.equal(v.frame().pixels[9*320+5],0xf800)
})
import {costume as decodeRig} from './resources.mjs'

test('Towns, byte RLE, EGA and raw transparency strip indexes',()=>{
  const decode=b=>[...room(block('SMAP',long(12),b),8,1)]
  assert.deepEqual(decode([3,0x28,0x53,0x61]),[37,37,37,37,37,38,38,38])
  assert.deepEqual(decode([7,12,1,0]),[12,13,13,13,13,13,13,13])
  for(const codec of [8,9]) assert.deepEqual(decode([codec,2,6,7,11,8]),[6,7,8,8,8,8,8,8])
  assert.deepEqual(decode([10,0xc4,0x12,0x84]),[1,2,1,2,2,2,2,2])
  assert.deepEqual(decode([149,1,2,3,4,5,6,7,8]),[1,2,3,4,5,6,7,8])
  for(const c of [3,7,8,9,10,149]) assert.throws(()=>decode([c]))
})
test('vertical pan, follow and world-space foreground mask',()=>{
  const [idx,disk]=files(),p=archive(idx,[disk],{id:'tall',version:6})
  const source=new Uint8Array(320*400).fill(1)
  source.fill(2,320*200)
  const mask=new Uint8Array(40*400)
  mask[300*40+1]=128
  p.worlds.set(1,{width:320,height:400,source,masks:new Map([[1,mask]])})
  p.costumes.set(1,[{width:2,height:1,pixels:[3,3]}])
  const v=new Adventure(p)
  v.load(1);v.stopped=true
  Object.assign(v.actor(1),{room:1,x:9,y:300,costume:1,plane:1})
  v.camera.follow=1
  for(let i=0;i<25;i++) v.tick()
  assert.equal(v.camera.y,200)
  assert.deepEqual([...v.frame().pixels.slice(32008,32010)],[0xf800,0x7e0])
  const w=Adventure.restore(p,v.save())
  w.pan(160,true,0)
  assert.equal(w.camera.y,0)
  assert.equal(w.pixels[0],1)
})
test('one tick delays retain phase through save and prevent drift',()=>{
  const [idx,disk]=files(),p=archive(idx,[disk],{id:'clock',version:6})
  p.resource=block('SCRP',[...Array(60).fill([0,1,176]).flat(),0,7,66,5,101])
  let v=new Adventure(p)
  for(let n=1;n<=60;n++) {
    v.step60()
    if(n===17) v=Adventure.restore(p,v.save())
    assert.equal(v.globals[5],0)
  }
  v.step60()
  assert.equal(v.globals[5],7)
  assert.equal(v.clock,61)
})
test('limb stop persists, restart, hide, counter and cue are draw independent',()=>{
  const rig=costume(suit()),actor={id:2},events=[]
  const track=rig.animations.get(0)[0]
  track.seq=[0,121,0,122,113,124,123]
  rig.animations.set(1,[{...track,seq:[0]}])
  function pose(id,t) {
    rig.advance(actor,id,t,id,e=>events.push(e))
    return rig.pose(id,t,id,actor.limbs).length
  }
  assert.equal(pose(0,1),0)
  assert.equal(pose(1,0),0)
  assert.equal(pose(0,3),1)
  pose(0,4);pose(0,4);pose(0,5)
  assert.equal(actor.animCounter,1)
  assert.equal(events.length,1)
  assert.equal(pose(0,6),0)
})
test('camera wait and speech wait suspend only until completion',()=>{
  const [idx,disk]=files(),p=archive(idx,[disk],{id:'wait',version:6})
  p.resource=block('SCRP',[0,1,123,1,...le(176),120,169,170,0,4,66,7,169,169,0,9,66,7,101])
  p.worlds.set(1,{width:336,height:200,source:new Uint8Array(336*200),masks:new Map()})
  const v=new Adventure(p)
  v.speech={id:1,text:'wait',until:5}
  v.tick();v.tick()
  assert.equal(v.globals[7],0)
  v.tick()
  assert.equal(v.globals[7],4)
  v.tick();v.tick()
  assert.equal(v.globals[7],9)
})
