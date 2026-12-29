// Read-only smoke test. Run with a folder containing one trusted DOS release.
import {readFileSync,readdirSync} from 'node:fs'
import {join} from 'node:path'
import {Adventure} from './adventure.mjs'
import {openGame} from './resources.mjs'
import {soundAssets} from './audio.mjs'
import {defineBank,render} from '@lowtolerance/taf-audio'
const [folder,version]=process.argv.slice(2)
const files=new Map(readdirSync(folder).filter(f=>/\.(\d{3}|la\d)$/i.test(f)).map(f=>[f,readFileSync(join(folder,f))]))
try {
 const p=openGame(files,{id:'probe',version:Number(version)})
 const sounds=soundAssets(p)
 const bank=defineBank(sounds,{onskip:()=>{}})
 console.log({version,rooms:p.rooms.size,scripts:p.programs.size,costumes:p.costumes.size,sounds:bank.ids.length})
 for(const id of bank.ids){
   const {left}=render(bank,id,{seconds:5,rate:12000})
   if(left.some(x=>Math.abs(x)>0.001)){console.log('non-silent mixer output',id);break}
 }
 const vm=new Adventure(p)
 try {
   for(let n=0;n<300;n++){vm.tick();if(n%10===0) vm.frame()}
   console.log('300 ticks completed',vm.scene)
 } catch(e) {
   console.log('scene',vm.scene,'tick',vm.time,'pc',vm.pc,'next',vm.code[vm.pc])
   throw e
 }
} catch(e) {console.log(e.message);process.exitCode=1}
