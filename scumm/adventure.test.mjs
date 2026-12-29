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
