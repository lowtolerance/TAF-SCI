import {playback,soundAssets} from './audio.mjs'
import {Bitmap,Column,Text,createElement as h,runView} from '@lowtolerance/taf'
import {Adventure,room,cel} from './adventure.mjs'

// Original test room and script. No external assets.
export function harbor() {
  const data=new Uint8Array(168+40*1601),v=new DataView(data.buffer)
  v.setUint32(0,0x534d4150)
  v.setUint32(4,data.length)
  for(let i=0;i<40;i++) {
    let p=168+i*1601
    v.setUint32(8+4*i,p,true)
    data[p++]=1
    for(let y=0;y<200;y++) {
      const c=y>=160?4:y>=119?(y%8===0&&i%4===0?5:2):y>100-(i%7)*4?6:1
      data.fill(c,p,p+8)
      p+=8
    }
  }
  function pose(step) {
    const runs=[]
    for(let x=0;x<16;x++) {
      if(x<3||x>12) runs.push(8,0x2c,8)
      else runs.push(0x18,0x2c,((x+step)%10<4?0x30:0)+8)
    }
    return cel(16,28,runs,[0,5,3,6])
  }
  const code=[0,1,123,0,1,0,40,0,172,0,1,127,
    0,1,157,197,0,1,157,76,0,1,0,210,0,172,126,
    0,1,186,...new TextEncoder().encode('I found the brass key.'),0,108,
    0,9,0,1,132,101]
  return {id:'harbor-1',version:6,rooms:new Map([[1,room(data)]]),
    costumes:new Map([[1,[pose(0),pose(5)]]]),names:new Map([[9,'Brass key']]),
    palette:[0,0x2396,0x118e,0xfac3,0x9285,0xff95,0x2128],
    resource:Uint8Array.of(83,67,82,80,0,0,0,code.length+8,...code)}
}

export function adventurePlayer(pack=harbor(),storage=new Map()) {
  return async ui=>{

    const audio=playback(ui.services?.audio)
    const session={...pack,audio}
    try {
      let vm=new Adventure(session),notice=''
      vm.tick()
      const render=()=>sceneView(vm,notice)
      return await runView(ui,render,{pointer:true,simulation:{tickRate:60,maxSteps:4,maxFPS:30,
        update(dt,n,a,ctx){vm.step60();if(vm.clock%2) ctx.invalidate()}},
        onKey({key},ctx) {
          if(['escape','esc'].includes(key.name)&&vm.skipScene()) return
          if(['escape','esc','f12'].includes(key.name)) return ctx.exit({reason:'left'})
          const k=key.ch?.toLowerCase()
          notice=''
          if(key.name==='f5'||(!pack.programs&&k==='s')) {storage.set(pack.id,vm.save());notice='Saved'}
          else if(key.name==='f7'||(!pack.programs&&k==='r')) {
            const saved=storage.get(pack.id)
            if(saved) {vm=Adventure.restore(session,saved);audio.close()}
            notice=saved?'Restored':'No save'
          }
          else if(pack.programs&&vm.cursor>0&&['left','right','up','down','enter'].includes(key.name)) {
            const x=vm.globals[44]+({left:-4,right:4}[key.name]??0)
            const y=vm.globals[45]+({up:-4,down:4}[key.name]??0)
            vm.pointer(x,y,key.name==='enter')
          }
          else if(pack.programs) vm.key(({enter:13,space:32,backspace:8}[key.name]??key.ch?.charCodeAt(0)))
          else if(['left','right','up','down'].includes(key.name)) {
            const a=vm.actor(pack.ego??1)
            vm.walk(a,Math.max(0,Math.min((pack.worlds?.get(a.room)?.width??320)-1,a.x+({left:-16,right:16}[key.name]??0))),
              Math.max(0,Math.min((pack.worlds?.get(a.room)?.height??200)-1,a.y+({up:-10,down:10}[key.name]??0))))
          }
        }})
    } finally { audio.close() }
  }
}
export default ui=>adventurePlayer()(ui)

export function gameBitmap(vm) {
  const frame=vm.frame()
  if(vm.cursor>0) {
    const x=vm.globals[44],y=vm.globals[45]
    for(let i=-4;i<=4;i++) {
      if(x+i>=0&&x+i<320) frame.pixels[y*320+x+i]^=65535
      if(i&&y+i>=0&&y+i<200) frame.pixels[(y+i)*320+x]^=65535
    }
  }
  const tree=Bitmap({grow:1,id:'scumm-room',frame})
  const paint=tree.props.children
  return h(tree.type,{...tree.props},size=>{
    const {cols,rows}=size
    const surface=paint(size)
    if(!surface) return surface
    const scale=Math.min(cols/320,rows/100)
    const w=Math.max(1,Math.round(320*scale)),h2=Math.max(1,Math.round(200*scale))
    return h(surface.type,{...surface.props,onPointer(event) {
      if(event.action!=='click') return false
      const x=event.col+0.5-((cols-w)>>1),y=event.row*2+1-((rows*2-h2)>>1)
      if(x<0||x>=w||y<0||y>=h2) return false
      return vm.pointer(x*320/w,y*200/h2,true)
    }})
  })
}

export function sceneView(vm,notice="") {
      const pack=vm.pack
      const items=vm.inventory().map(id=>pack.names?.get(id)??pack.objects?.get(vm.scene)?.get(id)?.name??String(id))
      const verbs=Object.values(vm.verbs??{}).filter(v=>v.mode===1&&v.key)
      const captions=verbs.map(v=>String.fromCharCode(v.key).toUpperCase()+' '+(v.name??v.id))
      const lines=verbs.some(v=>v.key>=49&&v.key<=57)?captions:[captions.join('  ')]
      const labels=Object.values(vm.labels??{}).slice(-4)
      return h(Column,{grow:1},
        pack.programs?gameBitmap(vm):h(Bitmap,{grow:1,frame:vm.frame()}),
        ...[...labels,...lines].filter(Boolean).slice(-9).map(line=>h(Text,{h:1},line)),
        h(Text,{h:1},vm.speech?.text??' '),
        h(Text,{h:1},'Inventory: '+(items.join(', ')||'empty')),
        h(Text,{h:1},notice||(pack.programs?'F5 save   F7 restore   Esc skip   F12 leave':'Arrows move   S save   R restore   Esc leave')))
    }

// Install sounds in the host's per-game bank before creating the caller session.
export function prepareAdventure(pack,skip) {
  const sounds=soundAssets(pack,skip)
  return {sounds,player:storage=>adventurePlayer(pack,storage)}
}
