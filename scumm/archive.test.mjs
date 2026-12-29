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
