import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {Bitmap} from '@lowtolerance/taf'
import {Adventure,room,cel} from './adventure.mjs'
import {harbor} from './harbor.mjs'
import {demo} from './index.mjs'

function draw(v,cols,rows) {
  const frame=Bitmap({frame:v.frame()}).props.children({cols,rows}).props.frame
  assert.equal(frame.ch.length,cols*rows)
  assert.ok(new Set(frame.fg).size>4)
  return createHash('sha256').update(JSON.stringify(frame)).digest('hex')
}
for(const [cols,rows] of [[80,25],[120,40]]) test('TAF Bitmap '+cols+'x'+rows,()=>{
  const pack=harbor(),v=new Adventure(pack)
  v.tick()
  assert.equal(v.actor(1).x,42)
  assert.equal(v.actor(1).costume,1)
  assert.equal(v.speech.text,'I found the brass key.')
  assert.deepEqual(v.inventory(),[])
  const hash=draw(v,cols,rows), saved=v.save()
  console.log(cols,rows,hash)
  for(let i=0;i<100;i++) v.tick()
  assert.equal(v.speech,null)
  assert.equal(v.actor(1).x,210)
  assert.deepEqual(v.inventory(),[9])
  assert.notEqual(draw(v,cols,rows),hash)
  const restored=Adventure.restore(pack,saved)
  assert.equal(draw(restored,cols,rows),hash)
  for(let i=0;i<100;i++) restored.tick()
  assert.equal(restored.save(),v.save())
  assert.throws(()=>Adventure.restore({...pack,id:'other'},saved))
})
test('v5 program still draws',()=>{
  const v=new Adventure({...harbor(),resource:demo(),version:5})
  v.tick()
  assert.equal(v.pixels[0],2)
})
test('bad runs and strip offsets',()=>{
  assert.throws(()=>cel(1,1,[0x12],[0,3]))
  assert.throws(()=>room(new Uint8Array(168)))
})
test('v6 stack and guards',()=>{
  const make=(...code)=>new Adventure({...harbor(),resource:Uint8Array.of(83,67,82,80,0,0,0,8+code.length,...code)})
  const v=make(0,3,0,4,20,67,1,0,101)
  v.tick()
  assert.equal(v.globals[1],7)
  assert.throws(()=>make(20).tick(),/underflow/)
  assert.throws(()=>make(115,253,255).tick(),/budget/)
})

import {createView} from '@lowtolerance/taf'
import {Screen} from '@lowtolerance/taf/term/screen'
import {sceneView} from './harbor.mjs'
test('complete TAF view includes room, dialogue and held item',()=>{
  for(const [w,h] of [[80,25],[120,40]]) {
    const v=new Adventure(harbor()),screen=new Screen(w,h),view=createView()
    v.tick()
    v.tick()
    view.draw(screen,sceneView(v))
    const frame=screen.snapshot(), text=frame.ch.join('')
    assert.match(text,/I found the brass key/)
    assert.match(text,/Inventory: Brass key/)
    assert.match(text,/Arrows move/)
    assert.ok(new Set(frame.fg).size>4)
    console.log('layout',w,h,createHash('sha256').update(JSON.stringify(frame)).digest('hex'))
  }
})

import {gameBitmap} from './harbor.mjs'
import {route} from './navigation.mjs'
function scriptVM(version,...code) {
  return new Adventure({...harbor(),version,resource:Uint8Array.of(83,67,82,80,0,0,0,8+code.length,...code)})
}

test('v5 print consumes nested strings and retains static menu lines',()=>{
  const vm=scriptVM(5,0x14,254,0,12,0,30,0,15,255,7,1,0,0,0x14,1,15,79,75,0,0)
  vm.strings={1:[65,255,7,2,0,0],2:[66,0]}
  vm.tick()
  assert.equal(vm.labels[30],'AB')
  assert.equal(vm.speech.text,'OK')
  assert.deepEqual(Adventure.restore(vm.pack,vm.save()).labels,vm.labels)
  const bad=scriptVM(5,0x14,1,15,255,7,1,0,0,0)
  bad.strings={1:[255,7,1,0,0]}
  assert.throws(()=>bad.tick(),/Nested message/)
})
test('v5 indexed references consume constant and variable offsets',()=>{
  const vm=scriptVM(5,26,50,32,3,0,77,0,26,54,0,3,0,154,55,0,50,32,54,32,0)
  vm.tick()
  assert.equal(vm.globals[53],77)
  assert.equal(vm.globals[55],77)
})
test('v6 comparisons preserve operand order and absent message handlers still consume text',()=>{
  for(const [op,result] of [[16,0],[17,1],[18,1],[19,0]]) {
    const vm=scriptVM(6,183,75,65,66,0,0,1,0,2,op,66,60,101)
    vm.tick()
    assert.equal(vm.globals[60],result)
  }
})
test('v6 actor defaults retain position and camera follows across rooms',()=>{
  const vm=scriptVM(6,0,1,157,197,157,83,0,1,121,101)
  Object.assign(vm.actor(1),{room:1,x:80,y:95,costume:5})
  vm.tick()
  assert.deepEqual([vm.scene,vm.actor(1).x,vm.actor(1).y,vm.actor(1).costume],[1,80,95,0])
})
test('TAF click excludes letterbox and dispatches the selected verb with room coordinates',()=>{
  const vm=scriptVM(6,101)
  vm.pack.programs=new Map([[12,Uint8Array.of(101)]])
  vm.userput=1
  vm.globals[32]=12
  vm.verbs={3:{id:3,mode:1,x:150,y:100,name:'Test'}}
  vm.camera.x=70
  const {onPointer}=gameBitmap(vm).props.children({cols:160,rows:60}).props
  assert.equal(onPointer({action:'click',col:80,row:1}),false)
  assert.equal(onPointer({action:'click',col:80,row:30}),true)
  assert.deepEqual(vm.tasks[0].locals.slice(0,3),[1,3,1])
  assert.equal(vm.globals[20],231)
  assert.equal(vm.globals[21],102)
})
test('narrow sloping walk boxes connect from either vertex ordering',()=>{
  const boxes=[[[1,1],[6,3],[6,3],[1,1]],[[6,3],[6,3],[12,5],[12,5]]]
  const path=route(boxes,{x:-1,y:1},{x:12,y:5},{width:16,height:8},true)
  assert.equal(path[0],92)
  assert.equal(path.at(-1),17)
  for(let i=1;i<path.length;i++) assert.ok([1,16].includes(Math.abs(path[i]-path[i-1])))
})
