import test from 'node:test'
import assert from 'node:assert/strict'
import {VM,scripts,demo} from './index.mjs'
const run=(...bytes)=>{const vm=new VM(Uint8Array.from(bytes)); vm.tick();return vm}
test('nested archive and bounds',()=>{
  const d=demo(), a=Uint8Array.of(76,69,67,70,0,0,0,d.length+8,...d)
  assert.deepEqual(scripts(a),scripts(d))
  for(let n=1;n<a.length;n++) assert.throws(()=>scripts(a.slice(0,n)))
})
test('yield, redraw, clipping and independent callers',()=>{
  const [code]=scripts(demo()), a=new VM(code), b=new VM(code)
  a.globals[100]=319
  a.globals[101]=199
  assert.equal(a.tick(),true)
  assert.equal(a.pixels.filter(x=>x===2).length,1)
  assert.equal(b.pixels[0],0)
  a.globals[100]=0
  a.globals[101]=0
  a.tick()
  assert.equal(a.pixels.at(-1),1)
  assert.equal(a.pixels.filter(x=>x===2).length,100)
})
test('signed wrap, local and bit writes',()=>{
  const v=run(26,1,0,255,127,70,1,0,154,0,64,1,0,26,1,128,5,0,160)
  assert.equal(v.locals[0],-32768)
  assert.equal(v.bits[1],1)
  assert.equal(v.tick(),false)
})
test('conditional relative branch',()=>{
  for(const n of [0,1]) assert.equal(run(72,0,0,n,0,3,0,70,1,0,0).globals[1],1-n)
})
test('invalid code stops with diagnostic',()=>{
  for(const code of [[24,253,255],[24,255,127],[26],[91,0,0,0,0],[107]])
    assert.throws(()=>run(...code))
})
