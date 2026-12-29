import test from 'node:test'
import assert from 'node:assert/strict'
import {defineBank,createSession,Mixer,encodeWav} from '@lowtolerance/taf-audio'
import {playback,sample,soundAssets} from './audio.mjs'
import {Adventure} from './adventure.mjs'
import {harbor} from './harbor.mjs'

function fixture(version) {
  const pack=harbor()
  const pcm=Buffer.alloc(4000,128)
  for(let i=0;i<500;i++) pcm[i]=128+((i*193%101)-50)
  const voc=Buffer.concat([Buffer.from('Creative Voice File\x1a'),Buffer.from([26,0,10,1,0,0,1,162,15,0,156,0]),pcm,Buffer.of(0)])
  pack.resources=new Map([['SOUN:7',Buffer.concat([Buffer.from('SOUN'),Buffer.alloc(4),voc])]])
  pack.version=version
  const script=version===5?[28,7,124,8,0,7,128,60,7,0]:[0,7,116,0,7,152,66,8,108,0,7,117,101]
  pack.resource=Uint8Array.of(83,67,82,80,0,0,0,8+script.length,...script)
  return pack
}
for(const version of [5,6]) test('v'+version+' VM through TAF session and PCM mixer',()=>{
  const pack=fixture(version),bank=defineBank(soundAssets(pack))
  const sink=new Mixer(bank.assets,22050)
  const session=createSession({bank,sink,now:()=>0})
  const audio=pack.audio=playback(session.service)
  try {
    const v=new Adventure(pack)
    session.grant(true)
    v.tick()
    assert.equal(v.globals[8],1)
    const left=new Float32Array(1024),right=left.slice()
    sink.render(left,right)
    assert.ok(left.some(x=>Math.abs(x)>0.001))
    assert.deepEqual(left,right)
    v.tick()
    assert.equal(audio.running(7),false)
    session.service.mute(true)
    audio.play(7)
    assert.equal(audio.running(7),false)
    session.service.mute(false)
    audio.play(7)
    assert.ok(audio.running(7))
    audio.close()
    assert.equal(audio.running(7),false)
  } finally {session.service.dispose()}
})
test('silent host consumes operands and skips unsupported formats',()=>{
  for(const version of [5,6]) {
    const v=new Adventure(fixture(version))
    v.tick();v.tick()
    assert.ok(v.stopped)
    assert.equal(v.globals[8],0)
  }
  assert.throws(()=>sample(fixture(6).resources.get('SOUN:7').subarray(0,80)))
  const bytes=encodeWav(new Float32Array(80),new Float32Array(80),8000)
  assert.equal(sample(bytes).sample.length,bytes.length)
  assert.deepEqual(soundAssets({resources:new Map([['SOUN:9',Buffer.alloc(0)]])}),{})
})
test('v5 boot commands preserve encoded strings and expression results',()=>{
 const pack=fixture(5)
 const code=[44,1,39,1,1,255,4,1,0,0,172,9,0,1,2,0,1,3,0,2,255,51,3,0,0,200,0,128,0]
 pack.resource=Uint8Array.of(83,67,82,80,0,0,0,code.length+8,...code)
 const v=new Adventure(pack)
 v.tick()
 assert.equal(v.globals[9],5)
 assert.deepEqual(v.strings[1],[255,4,1,0,0])
 assert.equal(v.cursor,1)
 assert.deepEqual(v.screenRange,[0,200])
})
test('v6 resource selection and array write/read',()=>{
 const pack=fixture(6)
 const code=[0,3,155,117,0,2,0,42,71,111,0,0,2,7,111,0,66,8,101]
 pack.resource=Uint8Array.of(83,67,82,80,0,0,0,code.length+8,...code)
 const v=new Adventure(pack)
 v.tick()
 assert.equal(v.globals[8],42)
 assert.equal(v.charset,3)
})
test('host preparation registers sound IDs and keeps services independent',async()=>{
 const {prepareAdventure}=await import('./harbor.mjs')
 const prepared=prepareAdventure(fixture(6))
 assert.deepEqual(Object.keys(prepared.sounds),['scumm.7'])
 const used=[]
 const audio=playback({play(id,{channel}){used.push([id,channel]);return {active:true,stop(){used.push(id)}}}})
 audio.play(7,true)
 audio.play(8)
 audio.stopMusic()
 assert.ok(audio.running(8))
 assert.ok(!audio.running(7))
 audio.close()
 assert.deepEqual(used,[['scumm.7','music'],['scumm.8','effects'],'scumm.7','scumm.8'])
})
test('v5 zero branches and v6 indexed array bounds',()=>{
 for(const [version,code] of [[5,[40,1,0,3,0,70,1,0,168,1,0,3,0,70,1,0,0]],
 [6,[0,1,0,2,192,199,8,0,0,1,0,2,0,2,75,8,0,0,1,0,2,11,8,0,66,1,101]]]) {
   const pack=fixture(version)
   pack.resource=Uint8Array.of(83,67,82,80,0,0,0,code.length+8,...code)
   const vm=new Adventure(pack)
   vm.tick()
   assert.equal(vm.globals[1],2)
 }
})
test('empty room and cutscene override survive restore',()=>{
 const pack=fixture(5),code=[88,1,24,4,0,128,70,1,0,88,0,0]
 pack.resource=Uint8Array.of(83,67,82,80,0,0,0,code.length+8,...code)
 const v=new Adventure(pack)
 v.load(1);v.load(0)
 assert.ok(v.pixels.every(x=>x===0))
 v.tick()
 const w=Adventure.restore(pack,v.save())
 assert.ok(w.skipScene())
 w.tick()
 assert.equal(w.globals[1],0)
 assert.equal(w.skipScene(),false)
})
