import {VM,scripts} from './index.mjs'

import {strips} from './resources.mjs'
import {route} from './navigation.mjs'
export {strips as room,limb as cel,archive,costume} from './resources.mjs'

const binary=new Map([
  [16,(a,b)=>+(a>b)],[17,(a,b)=>+(a<b)],[18,(a,b)=>+(a<=b)],[19,(a,b)=>+(a>=b)],
  [24,(a,b)=>+(!!a&&!!b)],[25,(a,b)=>+(!!a||!!b)],[14,(a,b)=>+(a===b)],[15,(a,b)=>+(a!==b)],
  [20,(a,b)=>a+b],[21,(a,b)=>a-b],[22,(a,b)=>a*b],
  [23,(a,b)=>{if(!b) throw Error('Division by zero');return Math.trunc(a/b)}]])

export class Adventure extends VM {
  camera={x:0,y:0,target:0,targetY:0,follow:null}
  wake=0
  clock=0
  tasks=[]
  enterRoom(obj,room,x,y) {
    const a=this.actor(this.globals[1]||1)
    this.load(room)
    a.room=this.scene
    const entry=this.pack.objects?.get(this.scene)?.get(obj)
    delete a.goal;delete a.path
    if(entry) {
      a.x=entry.walkX??entry.x
      a.y=entry.walkY??entry.y
      a.direction=(entry.direction??0)^1
    }
    this.pan(a.x,true,a.y)
    this.camera.follow=a.id
    if(x!==-1&&x!==32767) this.walk(a,x,y)
  }
  follow(id) {
    const a=this.actor(id)
    if(id&&a.room!==this.scene) {
      this.load(a.room)
      this.pan(a.x,true,a.y)
    }
    this.camera.follow=id||null
  }
  pan(center,snap=false,vertical=this.camera.targetY+100) {
    const world=this.pack.worlds?.get(this.scene)
    const max=Math.max(0,(world?.width??320)-320)
    this.camera.follow=null
    this.camera.target=Math.max(0,Math.min(max,Math.floor(center)-160))
    this.camera.targetY=Math.max(0,Math.min((world?.height??200)-200,Math.floor(vertical)-100))
    if(snap) this.scroll(this.camera.target,this.camera.targetY)
  }
  scroll(x,top=this.camera.y) {
    const w=this.pack.worlds?.get(this.scene)
    if(!w||(x===this.camera.x&&top===this.camera.y)) return
    this.camera.y=top
    this.camera.x=x
    for(let y=0;y<Math.min(200,w.height);y++) {
      const start=(y+top)*w.width+x
      this.pixels.set(w.source.subarray(start,start+Math.min(320,w.width)),320*y)
    }
  }
  delay(ticks) {
    const task=this.active??this
    task.wake=this.clock+Math.max(1,ticks)
  }
  stack=[]
  start(id,args=[],recursive=false,entry=false) {
    if(this.tasks.length>=32||args.length>16) throw Error('Script limit')
    const room=this.scene
    const code=entry?this.pack.entries.get(room):this.program(id,room)
    if(!code) throw Error('Missing script '+id)
    if(!recursive) this.tasks=this.tasks.filter(t=>t.id!==id)
    const locals=Array(16).fill(0)
    locals.splice(0,args.length,...args)
    this.tasks.push({id,room,entry,locals,stack:[],current:0,pc:0,stopped:false})
  }
  verbEntry(id,verb) {
    const code=this.pack.objects?.get(this.scene)?.get(id)?.verbs
    if(!code) return 0
    for(let i=8;i<code.length&&code[i];i+=3) {
      if(i+2>=code.length) throw Error('Truncated verb table')
      if(code[i]===verb||code[i]===255) {
        const pc=code[i+1]|(code[i+2]<<8)
        if(pc<8||pc>=code.length) throw Error('Invalid verb offset')
        return pc
      }
    }
    return 0
  }
  program(id,room) {
    if(id>=65536) return this.pack.objects?.get(room)?.get(id-65536)?.verbs
    return this.pack.locals?.get(room)?.get(id)??this.pack.programs?.get(id)
  }
  runTask(t) {
    const saved={}
    for(const k of ['pc','locals','stack','current','code','stopped']) saved[k]=this[k]
    try {
      this.code=t.entry?this.pack.entries.get(t.room):this.program(t.id,t.room)
      this.pc=t.pc;this.locals=Int16Array.from(t.locals);this.stack=t.stack
      this.current=t.current;this.stopped=false
      this.active=t
      if(this.pack.version===6) this.execute6()
      else super.tick()
      Object.assign(t,{pc:this.pc,current:this.current,locals:[...this.locals],stopped:this.stopped})
    } catch(error) {throw Error('script '+t.id+' pc '+this.pc+': '+error.message)}
    finally {delete this.active;Object.assign(this,saved)}
  }
  chore(a,n) {
    a.animCounter=0
    if(n>=248&&n<=255) {
      a.direction=n&3
      if(n>=252) {delete a.goal;delete a.path}
      delete a.anim
    } else a.anim=n*4+(a.direction??0)
    a.since=this.time
  }
  walk(a,x,y) {
    delete a.path
    let boxes=this.pack.walk?.get(a.room)
    if(this.boxFlags&&boxes) boxes=boxes.filter(b=>!(this.boxFlags[b.id]&128))
    if(boxes?.length&&!a.ignoreBoxes) {
      const path=route(boxes,a,{x,y},this.pack.worlds?.get(a.room),this.pack.systemVariables)
      if(!path?.length) {delete a.goal;return false}
      a.path=path
    }
    a.direction=Math.abs(x-a.x)>=Math.abs(y-a.y)?(x<a.x?0:1):(y<a.y?3:2)
    a.goal={x,y};a.since=this.time-1;delete a.anim
    return true
  }
  actors=new Map()
  owners=new Map()
  scene=0
  current=0
  speech=null
  time=0
  constructor(pack) {
    super(scripts(pack.resource)[pack.index??0])
    this.pack=pack
    if(![5,6].includes(pack.version)) throw Error('Expected v5 or v6')
  }
  actor(id) {
    if(!Number.isInteger(id)||id<0||id>255) throw Error('Bad actor')
    if(!this.actors.has(id)) this.actors.set(id,{id,x:0,y:0,room:0,costume:0})
    return this.actors.get(id)
  }
  load(id) {
    id=this.roomMap?.[id]??id
    if(id!==0&&!this.pack.rooms.has(id)) throw Error('Missing room '+id)
    if(this.scene!==id) this.tasks=this.tasks.filter(t=>!t.entry&&!this.pack.locals?.get(t.room)?.has(t.id))
    this.camera={x:0,y:0,target:0,targetY:0,follow:null}
    delete this.boxFlags
    this.paletteIndex=0
    delete this.labels
    this.scene=id
    if(this.pack.systemVariables) this.globals[4]=id
    if(id===0){this.pixels.fill(0);return}
    if(this.pack.entries?.has(id)) this.start(-id,[],false,true)
    this.pixels.set(this.pack.rooms.get(id))
  }
  take(id,owner=this.pack.ego??1) { this.owners.set(id,owner) }
  inventory(owner=this.pack.ego??1) {
    return [...this.owners].filter(([,v])=>v===owner).map(([k])=>k)
  }
  pop() {
    if(!this.stack.length) throw Error('Stack underflow')
    return this.stack.pop()
  }
  push(v) {
    if(this.stack.length>=1024) throw Error('Stack overflow')
    this.stack.push(v|0)
  }
  message(read=()=>this.byte(),budget={remaining:4096},depth=0) {
    if(depth>8) throw Error('Nested message limit')
    let text=''
    while(budget.remaining-->0) {
      const c=read()
      if(!c) return text
      if(c===255||c===254) {
        const cmd=read()
        if([1,2,3,8].includes(cmd)){text+=' ';continue}
        const arg=read()|(read()<<8)
        if(cmd===4) text+=String(this.globals[arg]??0)
        if(cmd===7&&this.strings[arg]) {
          const source=this.strings[arg]
          let pos=0
          text+=this.message(()=>source[pos++]??0,budget,depth+1)
        }
        if(cmd===10) for(let k=0;k<12;k++) read()
      } else text+=c<32?' ':String.fromCharCode(c)
    }
    throw Error('Unterminated text')
  }
  talk(id) {
    const text=this.message()
    this.speech={id,text,start:this.time,until:this.time+Math.max(60,text.length*3)}
  }
  print5(id) {
    const style=this.textStyle??={}
    for(let i=0;i<64;i++) {
      const mode=this.byte(),arg=()=>this.arg(mode&128)
      if(mode===255) return
      switch(mode&31) {
        case 0:style.x=arg();style.y=this.arg(mode&64);break
        case 1:style.color=mode&128?this.read():this.byte();break
        case 2:style.right=arg();break
        case 4:style.center=true;break
        case 6:style.center=false;break
        case 7:style.overhead=true;break
        case 8:style.voice=[arg(),this.arg(mode&64)];break
        case 15:{
          if(id!==254) this.talk(id)
          else {
            const text=this.message(),y=style.y??0
            const labels=this.labels??={}
            if(text.trim()) labels[y]=text
            else delete labels[y]
          }
          return
        }
        default:throw Error('Print command '+mode)
      }
    }
    throw Error('Print limit')
  }
  dimensions={}
  strings={}
  cursor=0
  userput=0
  cursorCommand(n) {
    if(n===13) {this.charset=this.byte();return}
    if(n===14) {
      this.colors=[]
      for(let mode=this.byte();mode!==255;mode=this.byte()) {
        if(this.colors.length>=16) throw Error('Charset color overflow')
        this.colors.push(this.arg(mode&128))
      }
      return
    }
    if(n<1||n>8) throw Error('Unsupported cursor command '+n)
    const k=(n-1)&2?'userput':'cursor'
    this[k]=n<5?n%2:this[k]+(n%2?1:-1)
  }
  actorAt(x,y) {
    let found=0
    for(const a of this.actors.values()) {
      if(a.room===this.scene&&a.costume&&Math.abs(a.x-x)<(a.width??24)/2&&y<=a.y&&y>a.y-(a.height??48)) found=a.id
    }
    return found
  }
  objectAt(x,y) {
    let found=0
    for(const [id,o] of this.pack.objects?.get(this.scene)??[]) {
      const {x:left=o.x,y:top=o.y}=this.objects[id]??{}
      if(x>=left&&x<left+o.w&&y>=top&&y<top+o.h) {
        if(this.owners.has(id)&&this.owners.get(id)!==15) continue
        if(this.pack.version===5) return id
        found=id
      }
    }
    return found
  }
  verbRange(mode,first,last,slot) {
    const saved=(this.savedVerbs??={})[slot]??={}
    const active=this.verbs??={}
    if(mode<1||mode>3||last-first>255) throw Error('Invalid verb range')
    for(let i=first;i<=last;i++) {
      if(mode===1&&active[i]){saved[i]=active[i];delete active[i]}
      else if(mode===2&&saved[i]){active[i]=saved[i];delete saved[i]}
      else if(mode===3) delete saved[i]
    }
  }
  verbAt(x,y) {
    for(const v of Object.values(this.verbs??{}).reverse()) {
      if(v.mode!==1||v.x===undefined) continue
      const obj=this.pack.objects?.get(v.room??this.scene)?.get(v.image)
      const width=obj?.w??(v.name?.length??0)*8
      const left=v.x-(v.center?Math.floor(width/2):0)
      if(x>=left&&x<left+width&&y>=v.y&&y<v.y+(obj?.h??8)) return v.id
    }
    return 0
  }
  pointer(x,y,click=false) {
    if(!Number.isFinite(x)||!Number.isFinite(y)) return false
    const g=this.globals
    g[44]=Math.max(0,Math.min(319,Math.floor(x)))
    g[45]=Math.max(0,Math.min(199,Math.floor(y)))
    g[20]=g[44]+this.camera.x
    g[21]=g[45]+this.camera.y-(this.screenRange?.[0]??0)
    if(!click||this.userput<=0||!g[32]) return false
    const verb=this.verbAt(g[44],g[45])
    this.start(g[32],verb?[1,verb,1]:[2,0,1])
    return true
  }
  key(code) {
    if(!Number.isInteger(code)||code<1||code>65535||this.userput<=0) return false
    this.globals[0]=code
    const verb=Object.values(this.verbs??{}).find(v=>v.mode===1&&v.key===code)
    if(this.globals[32]) this.start(this.globals[32],verb?[1,verb.id,1]:[4,code,1])
    return true
  }
  launch(child) {
    const parent=this.active
    if((this.depth??0)>=16) throw Error('Nested script limit')
    this.depth=(this.depth??0)+1
    try {this.runTask(child)}
    finally {
      if(!--this.depth) delete this.depth
      if(parent) this.active=parent
      else delete this.active
    }
    if(child.stopped) this.tasks=this.tasks.filter(t=>t!==child)
    else if(!child.wake) child.wake=this.clock+2
  }
  beginScene(id,args) {
    if(this.cutsceneParent) throw Error('Recursive cutscene start')
    const parent=this.active
    this.start(id,args)
    const child=this.tasks.at(-1)
    this.cutsceneParent=parent??this
    try {this.runTask(child)}
    finally {this.active=parent;delete this.cutsceneParent}
    if(child.stopped) this.tasks=this.tasks.filter(t=>t!==child)
    else if(!child.wake) child.wake=this.clock+2
  }
  freeze(mode) {
    for(const t of this.tasks) {
      if(!mode&&t.frozen) t.frozen--
      if(mode&&t!==this.active&&t!==this.cutsceneParent&&(!t.resistant||(mode&128))) t.frozen=(t.frozen??0)+1
    }
  }
  skipScene() {
    const task=this.tasks.findLast(t=>t.skipTarget!==undefined)??this
    if(task.skipTarget===undefined) return false
    this.globals[5]=1
    task.pc=task.skipTarget;task.wake=0;delete task.skipTarget
    return true
  }
  paletteOverrides={}
  palette() {
    const original=this.pack.palettes?.get(this.scene)??this.pack.palette
    return this.paletteOverrides[this.scene]??original
  }
  intensity(start,end,r,g,b) {
    const base=this.pack.paletteSets?.get(this.scene)?.[this.paletteIndex]??this.pack.palettes?.get(this.scene)??this.pack.palette
    for(let i=Math.max(0,start);i<=Math.min(255,end);i++) {
      const c=base[i]
      this.setColor(i,((c>>8)&248)*r/255,((c>>3)&252)*g/255,((c<<3)&248)*b/255)
    }
  }
  setColor(index,r,g,b) {
    const p=this.paletteOverrides[this.scene]??=Array.from(this.palette())
    if(index>=0&&index<256) p[index]=((r&248)<<8)|((g&252)<<3)|((b&255)>>3)
  }
  objects={}
  drawObject(id,state=1,x,y) {
    const obj=this.pack.objects?.get(this.scene)?.get(id)
    const pos=this.objects[id]??={}
    pos.state=state;pos.x=x??pos.x??obj?.x;pos.y=y??pos.y??obj?.y
    if(obj&&state) for(const [other,o] of this.pack.objects.get(this.scene)) {
      const peer=this.objects[other]
      if(other!==id&&peer?.state&&o.w===obj.w&&o.h===obj.h&&peer.x===pos.x&&peer.y===pos.y) peer.state=0
    }
  }
  extension(op) {
    const byte=flag=>flag?this.read():this.byte()
    const id=()=>byte(op&128)
    if((op&127)===22) {
      const [a,i]=this.ref(),limit=id()
      this.seed=(Math.imul(this.seed??541,1664525)+1013904223)>>>0
      a[i]=Math.floor(this.seed/4294967296*(1+limit))
    } else if((op&127)===5) {
      const key=this.arg(op&128),mode=this.byte()
      if(mode===255) this.drawObject(key)
      else if((mode&31)===1) this.drawObject(key,1,8*this.arg(mode&128),8*this.arg(mode&64))
      else if((mode&31)===2) this.drawObject(key,this.arg(mode&128))
      else throw Error('Object command '+mode)
    } else if((op&63)===7) this.drawObject(this.arg(op&128),byte(op&64))
    else if((op&127)===20||op===216) this.print5(op===216?this.globals[1]:id())
    else if((op&127)===93||(op&127)===29) {
      const id=this.arg(op&128),set=(op&127)===93
      const flags=this.classFlags??={}
      let value=flags[id]??this.pack.classes?.[id]??0,match=true
      for(let mode=this.byte();mode!==255;mode=this.byte()) {
        const arg=this.arg(mode&128),index=arg&127
        if(!arg&&set){value=0;continue}
        if(!index||index>32) throw Error('Invalid class '+arg)
        const mask=1<<(index-1)
        if(set) value=arg&128?value|mask:value&~mask
        else match=match&&(!!(value&mask)===!!(arg&128))
      }
      if(set) flags[id]=value
      else this.jump(!match)
    }
    else if((op&63)===53) {
      const [a,i]=this.ref()
      a[i]=this.objectAt(byte(op&128),byte(op&64))
    }
    else if((op&127)===15) {
      const [a,i]=this.ref()
      a[i]=this.objects[this.arg(op&128)]?.state??0
    }
    else if(op===64||op===192) {
      const args=[]
      if(op===64) for(let m=this.byte();m!==255;m=this.byte()) args.push(this.arg(m&128))
      const scenes=this.cutscenes??=[]
      if(op===64) scenes.push(args[0]??0)
      else {args.push(scenes.pop()??0);this.globals[5]=0}
      const script=this.globals[op===64?35:36]
      if(script&&op===64) this.beginScene(script,args)
      else if(script) {this.start(script,args);this.launch(this.tasks.at(-1))}
    }
    else if((op&127)===19) {
      let a=this.actor(id())
      for(let m=this.byte();m!==255;m=this.byte()) {
        const sub=m&31,x=()=>byte(m&128),y=()=>byte(m&64)
        const prop={1:'costume',4:'walkFrame',6:'standFrame',12:'talkColor',14:'initFrame',
          16:'width',19:'plane',22:'animSpeed',23:'shadow'}[sub]
        if(prop){a[prop]=x();if(sub===1) delete a.limbs}
        else if(sub===0) x()
        else if(sub===2){a.speedX=x();a.speedY=y()}
        else if(sub===3) a.sounds=[x()]
        else if(sub===5){a.talkFrame=x();a.talkEnd=y()}
        else if(sub===7){x();y();byte(m&32)}
        else if(sub===8){
          const {id,room,x,y}=a
          a={id,room,x,y,costume:0};this.actors.set(id,a)
        }
        else if(sub===9) a.elevation=this.arg(m&128)
        else if(sub===10) Object.assign(a,{initFrame:1,walkFrame:2,standFrame:3,talkFrame:4,talkEnd:5})
        else if(sub===11) (a.colors??={})[x()]=y()
        else if(sub===13) a.name=this.message()
        else if(sub===17){a.scale=x();a.scaleY=y()}
        else if(sub===18) delete a.plane
        else if(sub===20||sub===21) a.ignoreBoxes=sub===20
        else throw Error('Actor command '+sub)
      }
    }
    else if((op&63)===41) this.take(this.arg(op&128),byte(op&64))
    else if((op&63)===37){const obj=this.arg(op&128);byte(op&64);this.take(obj,this.globals[1])}
    else if((op&127)===16){const [a,i]=this.ref();a[i]=this.owners.get(this.arg(op&128))??15}
    else if((op&127)===49){const [a,i]=this.ref();a[i]=this.inventory(id()).length}
    else if((op&63)===61){const [a,i]=this.ref();a[i]=this.inventory(id())[byte(op&64)-1]??0}
    else if([3,6,34,35,59,67,86,99,108,113].includes(op&127)) {
      const [a,i]=this.ref(),kind=op&127
      const n=kind===35||kind===67?this.arg(op&128):id()
      const obj=this.actors.get(n)??this.objects[n]??this.pack.objects?.get(this.scene)?.get(n)??{}
      a[i]=({3:obj.room,6:obj.elevation,34:obj.animCounter,35:obj.y,59:obj.scale??255,67:obj.x,86:+!!obj.goal,113:obj.costume,99:obj.direction,108:obj.width??24})[kind]??0
    }
    else if((op&127)===122) {
      const n=id(),verbs=this.verbs??={}
      let v=verbs[n]??={id:n}
      for(let m=this.byte();m!==255;m=this.byte()) {
        const sub=m&31
        const prop={3:'color',4:'highlight',16:'dimColor',18:'key',23:'background'}[sub]
        if(prop) v[prop]=byte(m&128)
        else if(sub===1||sub===22){v.image=this.arg(m&128);v.room=sub===22?byte(m&64):this.scene}
        else if(sub===2) v.name=this.message()
        else if(sub===5){v.x=this.arg(m&128);v.y=this.arg(m&64)}
        else if(sub===6||sub===7||sub===17) v.mode=sub===6?1:sub===7?0:2
        else if(sub===8) delete verbs[n]
        else if(sub===9) v=verbs[n]={id:n}
        else if(sub===19) v.center=true
        else if(sub===20) v.name=String.fromCharCode(...(this.strings[this.arg(m&128)]??[]).slice(0,256)).split('\0')[0]
        else throw Error('Verb command '+sub)
      }
    }
    else if((op&127)===96) this.freeze(id())
    else if(op===76) {
      const args=[]
      for(let m=this.byte();m!==255;m=this.byte()) args.push(this.arg(m&128))
      this.pack.onSoundCommand?.(args)
    }
    else if(op===171){
      const m=this.byte()
      this.verbRange(m&31,byte(m&128),byte(m&64),byte(m&32))
    }
    else if((op&31)===25) {
      const verb=id(),script=this.globals[33]
      if(verb===254) this.tasks=this.tasks.filter(t=>t.id!==script)
      else {
        const first=this.arg(op&64),second=this.arg(op&32)
        if(script) this.start(script,[verb,first,second])
      }
    }
    else if((op&63)===55) {
      const obj=this.arg(op&128),pc=this.verbEntry(obj,byte(op&64)),args=[]
      for(let m=this.byte();m!==255;m=this.byte()) args.push(this.arg(m&128))
      if(pc){this.start(65536+obj,args);this.tasks.at(-1).pc=pc}
    }
    else if((op&63)===11){
      const [a,i]=this.ref()
      a[i]=this.verbEntry(this.arg(op&128),byte(op&64))
    }
    else if((op&63)===21) {
      const [a,i]=this.ref()
      a[i]=this.actorAt(this.arg(op&128),this.arg(op&64))
    }
    else if((op&63)===54||(op&63)===9) {
      const a=this.actor(id()),n=this.arg(op&64)
      const target=this.actors.get(n)??this.pack.objects?.get(this.scene)?.get(n)
      if(target) {
        if((op&63)===54) this.walk(a,target.walkX??target.x,target.walkY??target.y)
        else a.direction=a.x>target.x?0:1
      }
    }
    else if((op&63)===36) this.enterRoom(this.arg(op&128),byte(op&64),this.signed(),this.signed())
    else if((op&127)===38) {
      const [a,i]=this.ref(),count=this.byte()
      if(!count||i+count>a.length) throw Error('Invalid variable range')
      for(let j=0;j<count;j++) a[i+j]=op&128?this.signed():this.byte()
    }
    else if((op&63)===52) {
      const [a,i]=this.ref()
      const find=n=>this.actors.get(n)??this.pack.objects?.get(this.scene)?.get(n)
      const o=find(this.arg(op&128)),p=find(this.arg(op&64))
      a[i]=o&&p?Math.max(Math.abs((o.walkX??o.x)-(p.walkX??p.x)),Math.abs((o.walkY??o.y)-(p.walkY??p.y))):255
    }
    else if(op===88) {
      const mode=this.byte(),task=this.active??this
      if(mode===0) delete task.skipTarget
      else if(mode===1&&this.byte()===24) {
        const offset=this.signed()
        task.skipTarget=this.pc+offset
      } else throw Error('Bad override')
    }
    else if((op&127)===104) {
      const [a,i]=this.ref(),n=id()
      a[i]=Number((this.pack.boot===n&&!this.stopped)||this.tasks.some(t=>!t.stopped&&t.id===n))
    }
    else if(op===40||op===168) this.jump((this.read()===0)!==(op===40))
    else if(op===51) {
      const mode=this.byte()
      switch(mode&31){
        case 1:this.bounds=[this.arg(mode&128),this.arg(mode&64)];break
        case 3:this.screenRange=[this.arg(mode&128),this.arg(mode&64)];break
        case 4:case 11:{
          const r=this.arg(mode&128),g=this.arg(mode&64),b=this.arg(mode&32)
          const m=this.byte(),start=byte(m&128)
          if((mode&31)===4) this.setColor(start,r,g,b)
          else this.intensity(start,byte(m&64),r,g,b)
          break
        }
        case 8:{
          const value=byte(mode&128)
          this.intensity(byte(mode&64),byte(mode&32),value,value,value)
          break
        }
        case 5:case 6:this.shake=(mode&31)===5;break
        case 10:this.effect=this.arg(mode&128);break
        default:throw Error('Room operation '+mode)
      }
    }
    else if(op===204){const target=this.byte();this.roomMap??={};for(let r=this.byte();r;r=this.byte()) if(r>=128)this.roomMap[r]=target}
    else if(op===12) {
      // Resources are resident for the lifetime of the pack.
      const mode=this.byte(),sub=mode&63
      if(sub<1||sub>20) throw Error('Resource command '+sub)
      if(sub!==17) {
        const resource=byte(mode&128)
        if(sub===18) this.charset=resource
        if(sub===19&&this.charset===resource) this.charset=0
        if(sub===20) this.arg(mode&64)
      }
    }
    else if(op===39) {
      const mode=this.byte(),sub=mode&31
      const dest=sub===4?this.ref():null
      const key=byte(mode&128)
      if(sub===1) {
        const value=[]
        for(let c=this.byte();c;c=this.byte()) {
          if(value.length>=4096) throw Error('Long string')
          value.push(c)
          if(c===255) {
            const control=this.byte()
            value.push(control)
            if(![1,2,3,8].includes(control)) value.push(this.byte(),this.byte())
          }
        }
        this.strings[key]=[...value,0]
      } else {
        const index=byte(mode&64)
        if(sub===2) this.strings[key]=[...(this.strings[index]??[])]
        else if(sub===3&&index>=0&&index<this.strings[key]?.length) this.strings[key][index]=byte(mode&32)
        else if(sub===4) dest[0][dest[1]]=this.strings[key]?.[index]??0
        else if(sub===5&&index>=0&&index<=4096) this.strings[key]=Array(index).fill(0)
        else throw Error('Unsupported string operation '+sub)
      }
    }
    else if(op===44) this.cursorCommand(this.byte())
    else if(op===172) {
      const [dest,i]=this.ref(),base=this.stack.length
      for(let mode=this.byte();mode!==255;mode=this.byte()) {
        const kind=mode&31
        if(kind===1) this.push(this.arg(mode&128))
        else if(kind===6) {
          const nested=this.byte()
          if(![3,6,15,16,22,34,35,49,59,67,86,99,104,108,113,124].includes(nested&127)||!this.extension(nested)) throw Error('Expression opcode '+nested)
          this.push(this.globals[0])
        }
        else if(kind>=2&&kind<=5&&this.stack.length>=base+2) {
          const right=this.pop()
          this.push(binary.get(kind+18)(this.pop(),right))
        } else throw Error('Unsupported expression operation '+kind)
      }
      if(this.stack.length!==base+1) throw Error('Invalid expression')
      dest[i]=this.pop()
    }
    else if((op&127)===28||(op&127)===2) {const n=id();this.pack.audio?.play(n,(op&127)===2)}
    else if((op&127)===60) {const n=id();this.pack.audio?.stop(n)}
    else if(op===32) this.pack.audio?.stopMusic()
    else if((op&127)===124) {
      const [a,i]=this.ref(),sound=id()
      a[i]=Number(!!this.pack.audio?.running(sound))
    }
    else if(op===174) {
      const address=this.pc-1,mode=this.byte(),kind=mode&31
      if(kind<1||kind>4) throw Error('Wait command '+mode)
      const wait=kind===1?this.actor(byte(mode&128)).goal:kind===2?this.speech:
        kind===3?this.camera.x!==this.camera.target:this.tasks.some(t=>t.id===this.globals[33])
      if(wait){this.pc=address;this.delay(2)}
    }
    else if(op===43) this.delay(this.read())
    else if(op===46) this.delay(this.word()+65536*this.byte())
    else if((op&127)===50) this.pan(this.arg(op&128),true)
    else if((op&127)===18) this.pan(this.arg(op&128))
    else if((op&127)===82) this.follow(id())
    else if((op&31)===10||(op&127)===66) {
      const script=id(),args=[]
      for(let mode=this.byte();mode!==255;mode=this.byte()) {
        if(args.length>=16) throw Error('Argument limit')
        args.push(this.arg(mode&128))
      }
      this.start(script,args,!!(op&32))
      if((op&127)===66) this.stopped=true
      else if(op&64) this.tasks.at(-1).resistant=true
      if(this.pack.systemVariables) this.launch(this.tasks.at(-1))
    } else if((op&127)===98) {
      const n=id()
      if(!n||n===(this.active?.id??this.pack.boot)) this.stopped=true
      else this.tasks=this.tasks.filter(t=>t.id!==n)
    } else if((op&127)===114) this.load(id())
    else if([1,30].includes(op&31)) {
      const a=this.actor(id()||this.globals[1]||1),x=this.arg(op&64),y=this.arg(op&32)
      if((op&31)===30) this.walk(a,x,y)
      else {Object.assign(a,{x,y});delete a.path;delete a.goal}
    } else if((op&63)===45) this.actor(id()||this.globals[1]||1).room=byte(op&64)
    else if((op&63)===17) {
      const a=this.actor(id()||this.globals[1]||1)
      this.chore(a,byte(op&64))
    } else return false
    return true
  }
  execute6() {
    for(let n=0;n<4096;n++) {
      const op=this.byte()
      if(binary.has(op)) {
        const b=this.pop()
        this.push(binary.get(op)(this.pop(),b))
        continue
      }
      switch(op) {
        case 0:this.push(this.byte());break
        case 1:this.push(this.signed());break
        case 2:this.push(this.globals[this.byte()]);break
        case 3:this.push(this.read());break
        case 12:{const v=this.pop();this.push(v);this.push(v);break}
        case 13:this.push(+!this.pop());break
        case 26:this.pop();break
        case 78:case 79:case 86:case 87:{
          const [a,i]=op&1?this.ref():[this.globals,this.byte()]
          a[i]+=op<86?1:-1
          break
        }
        case 66:this.globals[this.byte()]=this.pop();break
        case 67:{const [a,i]=this.ref();a[i]=this.pop();break}
        case 92:this.jump(!!this.pop());break
        case 93:this.jump(!this.pop());break
        case 0x5e:case 0x5f:{
          const count=this.pop()
          if(count<0||count>16||count>this.stack.length) throw Error('Invalid argument list')
          const args=this.stack.splice(this.stack.length-count,count)
          const id=this.pop(),flags=op===94?this.pop():0
          this.start(id,args,!!(flags&2))
          if(flags&1) this.tasks.at(-1).resistant=true
          break
        }
        case 0xa3:{const verb=this.pop();this.push(this.verbEntry(this.pop(),verb));break}
        case 0x60:case 0xbe:{
          const count=this.pop()
          if(count<0||count>16||count>this.stack.length) throw Error('Invalid object arguments')
          const args=this.stack.splice(this.stack.length-count,count)
          const verb=this.pop(),id=this.pop(),flags=op===96?this.pop():0
          const pc=this.verbEntry(id,verb)
          if(pc) {
            this.start(65536+id,args,!!(flags&2))
            Object.assign(this.tasks.at(-1),{pc,resistant:!!(flags&1)})
          }
          break
        }
        case 0x68:{
          const count=this.pop()
          if(count<0||count>16||count>this.stack.length) throw Error('Bad cutscene arguments')
          const args=this.stack.splice(this.stack.length-count,count)
          const scenes=this.cutscenes??=[]
          if(scenes.length>=16) throw Error('Too many cutscenes')
          scenes.push(args[0]??0)
          if(this.globals[35]) this.beginScene(this.globals[35],args)
          break
        }
        case 0x67:{
          const value=this.cutscenes?.pop()??0
          this.globals[5]=0
          if(this.globals[36]) this.start(this.globals[36],[value])
          break
        }
        case 0x6a:this.freeze(this.pop());break
        case 0x69:this.pack.audio?.stopMusic();break
        case 0x6b:{
          const cmd=this.byte()
          if(cmd===156) this.charset=this.pop()
          else if(cmd===157) {
            const count=this.pop()
            if(count<0||count>16||count>this.stack.length) throw Error('Charset colors')
            this.colors=this.stack.splice(this.stack.length-count,count)
          } else this.cursorCommand(cmd-143)
          break
        }
        case 0xbc:case 0xc0:{
          const type=this.byte(),key=this.word()
          if(type===204){delete this.strings[key];delete this.dimensions[key];break}
          if(type<199||type>203) throw Error('Unknown array type '+type)
          const width=this.pop()+1,height=op===192?this.pop()+1:1
          if(width<1||height<1||width*height>65536) throw Error('Invalid array shape')
          this.dimensions[key]={type,width,height}
          this.strings[key]=Array(width*height).fill(0)
          break
        }
        case 6:case 7:case 10:case 11:case 70:case 71:case 74:case 75:{
          const id=op&1?this.word():this.byte()
          const value=op>=70?this.pop():null
          const col=this.pop(),row=op&8?this.pop():0
          const shape=this.dimensions[id]
          if(shape&&(col<0||col>=shape.width||row<0||row>=shape.height)) throw Error('Invalid array coordinates')
          const pos=col+row*(shape?.width??0)
          if(pos<0||pos>=65536) throw Error('Array bounds '+pos)
          if(value===null) this.push(this.strings[id]?.[pos]??0)
          else (this.strings[id]??=[])[pos]=value
          break
        }
        case 0x9c:{
          const mode=this.byte()
          if(mode===175){
            const i=this.pop(),b=this.pop(),g=this.pop(),r=this.pop()
            this.setColor(i,r,g,b)
          }
          else if(mode===213) {
            const index=this.pop(),p=this.pack.paletteSets?.get(this.scene)?.[index]
            if(!p) throw Error('Missing palette '+index)
            this.paletteOverrides[this.scene]=Array.from(p)
            this.paletteIndex=index
          }
          else if(mode===179||mode===182) {
            const end=this.pop(),start=this.pop(),b=this.pop()
            const g=mode===179?b:this.pop(),r=mode===179?b:this.pop()
            this.intensity(start,end,r,g,b)
          }
          else if(mode===181) this.effect=this.pop()
          else if(mode===176||mode===177) this.shake=mode===176
          else if(mode===172||mode===174) {
            const end=this.pop(),start=this.pop()
            if(mode===172) this.bounds=[start,end]
            else this.screenRange=[start,end]
          } else throw Error('Unsupported v6 room operation '+mode)
          break
        }
        case 0x9b:{
          const mode=this.byte()
          if(mode<100||mode>119||mode===116) throw Error('Resource command '+mode)
          const id=this.pop()
          if(mode===117) this.charset=id
          if(mode===118&&this.charset===id) this.charset=0
          if(mode===119) this.pop()
          break
        }
        case 0xa4:{const sub=this.byte();if(sub!==205)throw Error("Array command "+sub);const key=this.word(),start=this.pop();if(start<0||start>4096)throw Error("Bad array index");const data=Array(start).fill(0);for(let c=this.byte();c;c=this.byte()){if(data.length>=8192)throw Error("String too long");data.push(c)}this.strings[key]=[...data,0];break}
        case 0xac:{
          const n=this.pop()
          if(n<0||n>32||n>this.stack.length) throw Error('Bad audio command')
          const args=this.stack.splice(this.stack.length-n,n)
          this.pack.onSoundCommand?.(args)
          break
        }
        case 0x74:case 0x76:{const n=this.pop();this.pack.audio?.play(n,op===118);break}
        case 0x75:{const n=this.pop();this.pack.audio?.stop(n);break}
        case 0x98:{const n=this.pop();this.push(Number(!!this.pack.audio?.running(n)));break}
        case 0x78:case 0x7a:this.pan(this.pop(),op===122);break
        case 0x79:this.follow(this.pop());break
        case 0xa9:{
          const kind=this.byte()
          if(kind===168) {
            const moving=!!this.actor(this.pop()).goal
            this.jump(moving)
            if(moving) return
          } else if(kind===169||kind===170) {
            const c=this.camera
            if(kind===169?this.speech:c.x!==c.target||c.y!==c.targetY) {this.pc-=2;return}
          } else throw Error('Unsupported wait '+kind)
          break
        }
        case 0xca:this.delay(2*Math.max(1,this.pop()));return
        case 0xb3:{
          const script=this.globals[33]
          if(script) this.tasks=this.tasks.filter(t=>t.id!==script)
          break
        }
        case 0xb0:case 0xb1:case 0xb2:
          this.delay(this.pop()*[1,60,3600][op-176]);return
        case 0xad:{
          const n=this.pop()
          if(n<0||n>128||n>=this.stack.length) throw Error('Invalid membership list')
          const list=this.stack.splice(this.stack.length-n,n)
          this.push(+list.includes(this.pop()))
          break
        }
        case 0xa0:case 0x9f:{
          const y=this.pop(),x=this.pop()
          let found=0
          if(op===160) found=this.objectAt(x,y)
          else found=this.actorAt(x,y)
          this.push(found)
          break
        }
        case 0x94:{const y=this.pop();this.push(this.verbAt(this.pop(),y));break}
        case 0x95:{
          if(this.byte()!==115) throw Error('Expected override jump')
          const offset=this.signed()
          ;(this.active??this).skipTarget=this.pc+offset
          break
        }
        case 0x96:delete (this.active??this).skipTarget;break
        case 0x87:case 0x88:{
          const hi=this.pop(),lo=op===136?this.pop():0
          this.seed=(Math.imul(this.seed??541,1664525)+1013904223)>>>0
          this.push(lo+Math.floor(this.seed/4294967296*(hi-lo+1)));break
        }
        case 0x8a:this.push(+!!this.actor(this.pop()).goal);break
        case 0x8c:this.push(this.actor(this.pop()).room);break
        case 0x8d:case 0x8e:{
          const id=this.pop(),o=this.actors.get(id)??this.objects[id]??this.pack.objects?.get(this.scene)?.get(id)
          this.push(o?.[op===141?'x':'y']??0);break
        }
        case 0xc4:this.push(Math.abs(this.pop()));break
        case 0xc5:case 0xc6:case 0xc7:{
          const point=()=>{const y=this.pop();return {x:this.pop(),y}}
          const locate=()=>{
            const id=this.pop(),a=this.actors.get(id)
            if(a) return a.room===this.scene?a:null
            return this.objects[id]??this.pack.objects?.get(this.scene)?.get(id)
          }
          const b=op===197?locate():point(),a=op===199?point():locate()
          this.push(a&&b?Math.hypot(a.x-b.x,a.y-b.y):255)
          break
        }
        case 0x8f:{
          const id=this.pop()
          this.push(this.actors.get(id)?.direction??this.pack.objects?.get(this.scene)?.get(id)?.direction??0)
          break
        }
        case 0x99:{
          const flags=this.pop(),count=this.pop()
          if(count<0||count>255||count>this.stack.length) throw Error('Invalid box list')
          const changed=this.boxFlags??={}
          for(const id of this.stack.splice(this.stack.length-count,count)) changed[id]=flags
          break
        }
        case 0x9a:break // route() computes connectivity from current walk boxes.
        case 0x90:{
          const a=this.actor(this.pop())
          const box=this.pack.walk?.get(a.room)?.findLast(points=>{
            const cross=points.map(([x,y],i)=>{
              const [u,v]=points[(i+1)%4]
              return (u-x)*(a.y-y)-(v-y)*(a.x-x)
            })
            return cross.some(Boolean)&&(cross.every(n=>n>=0)||cross.every(n=>n<=0))
          })
          this.push(box?.id??0)
          break
        }
        case 0xab:this.push(this.actor(this.pop()).animCounter??0);break
        case 0xa8:this.push(this.actor(this.pop()).width??24);break
        case 0xa2:this.push(this.actor(this.pop()).elevation??0);break
        case 0xaa:this.push(this.actor(this.pop()).scale??255);break
        case 0x91:this.push(this.actor(this.pop()).costume);break
        case 0x92:{const idx=this.pop();this.push(this.inventory(this.pop())[idx-1]??0);break}
        case 0x93:this.push(this.inventory(this.pop()).length);break
        case 0x8b:{const n=this.pop();this.push(Number(this.tasks.some(t=>!t.stopped&&t.id===n)));break}
        case 0x61:{const state=this.pop();this.drawObject(this.pop(),state||1);break}
        case 0x62:{const y=this.pop(),x=this.pop();this.drawObject(this.pop(),1,x,y);break}
        case 0x6d:case 0x6e:{
          const n=this.pop()
          if(n<0||n>32||n>=this.stack.length) throw Error('Invalid class list')
          const list=this.stack.splice(this.stack.length-n,n),id=this.pop()
          const flags=this.classFlags??={}
          let value=flags[id]??this.pack.classes?.[id]??0,match=true
          for(const arg of list) {
            if(!arg&&op===110) {value=0;continue}
            const index=arg&127
            if(!index||index>32) throw Error('Invalid class '+arg)
            const mask=1<<(index-1)
            if(op===109) match=match&&(!!(value&mask)===!!(arg&128))
            else value=arg&128?value|mask:value&~mask
          }
          if(op===109) this.push(+match)
          else flags[id]=value
          break
        }
        case 0x6f:this.push(this.objects[this.pop()]?.state??0);break
        case 0x70:{const state=this.pop();this.drawObject(this.pop(),state);break}
        case 0x7c:{
          const id=this.pop()
          if(!id||id===(this.active?.id??this.pack.boot)){this.stopped=true;return}
          this.tasks=this.tasks.filter(t=>t.id!==id)
          break
        }
        case 0x82:{
          const anim=this.pop(),a=this.actor(this.pop())
          this.chore(a,anim)
          break
        }
        case 0x65:case 0x66:this.stopped=true;return
        case 0x6c:return
        case 0x73:this.jump(true);break
        case 0x7b:this.load(this.pop());break
        case 0x7d:{
          const distance=this.pop(),id=this.pop(),a=this.actor(this.pop())
          const target=this.actors.get(id)??this.objects[id]??this.pack.objects?.get(this.scene)?.get(id)
          if(target&&a.room===this.scene) {
            const spacing=distance<0?(target.width??24):distance
            this.walk(a,target.x+Math.sign(a.x-target.x)*spacing,target.y)
          }
          break
        }
        case 0x7f:case 0x7e:{
          const room=op===127?this.pop():null,y=this.pop(),x=this.pop(),a=this.actor(this.pop())
          if(room===null) this.walk(a,x,y)
          else {Object.assign(a,{x,y,room:room===255||room===-1?a.room:room});delete a.goal;delete a.path}
          break
        }
        case 0xa5:{
          const mode=this.byte(),slot=this.pop(),last=this.pop()
          this.verbRange(mode-140,this.pop(),last,slot)
          break
        }
        case 0x9e:{
          const sub=this.byte(),task=this.active??this
          if(sub===196){task.verb=this.pop();break}
          const id=task.verb,verbs=this.verbs??={}
          if(!Number.isInteger(id)) throw Error('Missing verb')
          const v=verbs[id]??={id}
          const field={124:'image',126:'color',127:'highlight',133:'dimColor',135:'key',140:'background'}[sub]
          if(field) v[field]=this.pop()
          else if(sub===125) v.name=this.message()
          else if(sub===128){v.y=this.pop();v.x=this.pop()}
          else if(sub===129||sub===130||sub===134) v.mode=sub===129?1:sub===130?0:2
          else if(sub===131) delete verbs[id]
          else if(sub===132) verbs[id]={id}
          else if(sub===136) v.center=true
          else if(sub===137) v.name=String.fromCharCode(...(this.strings[this.pop()]??[]).slice(0,256)).split('\0')[0]
          else if(sub===139){v.room=this.pop();v.image=this.pop()}
          else if(sub!==255) throw Error('Verb mode '+sub)
          break
        }
        case 0x9d:{
          const sub=this.byte()
          if(sub===197) this.current=this.pop()
          else if(sub===78) {
            const count=this.pop()
            if(count<0||count>8||count>this.stack.length) throw Error('Invalid actor sounds')
            this.actor(this.current).sounds=this.stack.splice(this.stack.length-count,count)
          }
          else if(sub===76) {const a=this.actor(this.current);a.costume=this.pop();delete a.limbs}
          else {
            const a=this.actor(this.current)
            const prop={79:'walkFrame',81:'standFrame',84:'elevation',87:'talkColor',89:'initFrame',91:'width',92:'scale',94:'plane',97:'animSpeed',98:'shadow'}[sub]
            if(prop) a[prop]=this.pop()
            else if(sub===83) {
              const {id,room,x,y,direction}=a
              this.actors.set(id,{id,room,x,y,direction:direction??2,costume:0})
            }
            else if(sub===77){a.speedY=this.pop();a.speedX=this.pop()}
            else if(sub===80){a.talkEnd=this.pop();a.talkFrame=this.pop()}
            else if(sub===86){const value=this.pop();(a.colors??={})[this.pop()]=value}
            else if(sub===88) a.name=this.message()
            else if(sub===93) delete a.plane
            else if(sub===95||sub===96) a.ignoreBoxes=sub===95
            else if(sub===99){a.talkY=this.pop();a.talkX=this.pop()}
            else if(sub===198){const key=this.pop();(a.vars??={})[key]=this.pop()}
            else throw Error('Unsupported actor operation '+sub)
          }
          break
        }
        case 0x71:{const owner=this.pop();this.take(this.pop(),owner);break}
        case 0x72:this.push(this.owners.get(this.pop())??0);break
        case 0x83:{
          const second=this.pop()
          this.pop()
          const first=this.pop(),verb=this.pop()
          if(this.globals[33]) this.start(this.globals[33],[verb,first,second])
          break
        }
        case 0x85:{
          const y=this.pop(),x=this.pop(),room=this.pop()
          this.enterRoom(this.pop(),room,x,y)
          break
        }
        case 0x84:this.pop();this.take(this.pop());break
        case 0xb4:case 0xb5:case 0xb6:case 0xb7:case 0xb8:case 0xb9:{
          const mode=this.byte(),style=this.textStyle??={}
          if(mode===254) style.id=op===184?this.pop():op===185?this.globals[1]:255
          else if(mode===65){style.y=this.pop();style.x=this.pop()}
          else if(mode===66) style.color=this.pop()
          else if(mode===67) style.right=this.pop()
          else if(mode===69||mode===71) style.center=mode===69
          else if(mode===72) style.overhead=true
          else if(mode===74) style.mumble=true
          else if(mode===75) {
            if(op===182||op===183) {const msg=this.message();this.pack.onMessage?.(msg,op)}
            else this.talk(style.id??255)
          } else if(mode!==255) throw Error('Print mode '+mode)
          break
        }
        case 0xba:this.talk(this.pop());break
        case 0xbb:this.talk(this.pack.ego??1);break
        default:throw Error('Unsupported v6 opcode 0x'+op.toString(16)+' at '+(this.pc-1))
      }
    }
    throw Error('Instruction budget exceeded')
  }
  tick() {
    this.step60()
    return this.step60()
  }
  step60() {
    this.clock++
    if(this.pack.systemVariables) {
      const g=this.globals
      for(const i of [11,12,13,47]) g[i]++
      g[2]=this.camera.x+160
      g[3]=this.speech?1:0
      g[46]=2
      g[52]=this.cursor??0
      g[53]=this.userput??0
    }
    const frame=this.clock%2===1
    if(frame) this.time++
    if(this.speech?.until<=this.time) this.speech=null
    if(!this.stopped&&(this.wake?this.clock>=this.wake:frame)) {
      this.wake=0
      if(this.pack.version===6) this.execute6()
      else super.tick()
    }
    for(const t of this.tasks) if(t.frozen&&t.wake) t.wake++
    for(const t of [...this.tasks]) if(!t.frozen&&this.tasks.includes(t)&&(t.wake?this.clock>=t.wake:frame)) {
      t.wake=0
      this.runTask(t)
    }
    this.tasks=this.tasks.filter(t=>!t.stopped)
    if(!frame) return !this.stopped||this.tasks.length>0
    for(const a of this.actors.values()) if(a.goal) {
      if(a.path) {
        for(let n=0;n<2&&a.path.length;n++) {
          const p=a.path.pop()
          const width=this.pack.worlds?.get(a.room)?.width??320
          const x=p%width,y=Math.floor(p/width)
          a.direction=x!==a.x?(x<a.x?0:1):(y<a.y?3:2)
          a.x=x;a.y=y
        }
        if(!a.path.length){delete a.path;delete a.goal}
        continue
      }
      for(const k of ['x','y']) a[k]+=Math.max(-2,Math.min(2,a.goal[k]-a[k]))
      if(a.x===a.goal.x&&a.y===a.goal.y) delete a.goal
    }
    for(const a of this.actors.values()) {
      const rig=this.pack.costumes.get(a.costume)
      if(a.room!==this.scene||!rig?.advance) continue
      const {anim,body,step}=this.animation(a,rig)
      rig.advance(a,anim,step,body,event=>{
        const id=a.sounds?.[event.slot]
        if(id) this.pack.audio?.play(id)
        this.pack.onCue?.({...event,clock:this.clock})
      })
    }
    const cam=this.camera,actor=this.actors.get(cam.follow)
    if(actor&&actor.room===this.scene) {
      this.pan(actor.x,false,actor.y)
      cam.follow=actor.id
    }
    this.scroll(cam.x+Math.max(-8,Math.min(8,cam.target-cam.x)),cam.y+Math.max(-8,Math.min(8,cam.targetY-cam.y)))
    return !this.stopped||this.tasks.length>0
  }
  animation(a,rig) {
    const body=a.anim??((a.goal?(a.walkFrame??2)*4:(a.standFrame??3)*4)+(a.direction??0))
    const talk=(a.talkFrame??4)*4+(a.direction??0)
    const speaking=this.speech?.id===a.id&&rig.animations.has(talk)
    const start=speaking?this.speech.start:a.since
    return {body,anim:speaking?talk:body,step:Math.max(0,Math.floor((this.time-(start??0))/4))}
  }
  frame() {
    const palette=this.palette()
    const pixels=Uint16Array.from(this.pixels,v=>palette[v]??0)
    for(const [id,obj] of this.pack.objects?.get(this.scene)??[]) {
      const pos=this.objects[id],img=obj.images.get(pos?.state)
      if(this.owners.has(id)&&this.owners.get(id)!==15) continue
      if(!pos?.state||!img||!obj.w||!obj.h) continue
      if(obj.last!==img){obj.bitmap=strips(img,obj.w,obj.h);obj.last=img}
      const x0=pos.x-this.camera.x,y0=pos.y-this.camera.y
      for(let y=Math.max(0,-y0);y<Math.min(obj.h,200-y0);y++) {
        for(let x=Math.max(0,-x0);x<Math.min(obj.w,320-x0);x++){
          const color=obj.bitmap[y*obj.w+x]
          if(color!==obj.transparent) pixels[(y+y0)*320+x+x0]=palette[color]
        }
      }
    }
    for(const a of [...this.actors.values()].sort((a,b)=>a.y-b.y)) {
      if(a.room!==this.scene||!a.costume) continue
      const world=this.pack.worlds?.get(this.scene)
      let z=a.plane
      if(z===undefined&&world?.masks.size) {
        for(const box of this.pack.walk?.get(this.scene)??[]) {
          const cross=box.map(([x,y],i)=>{
            const [r,b]=box[(i+1)%4]
            return (r-x)*(a.y-y)-(b-y)*(a.x-x)
          })
          if(cross.every(n=>n>=0)||cross.every(n=>n<=0)) z=box.plane
        }
      }
      const mask=world?.masks.get(z)
      const paint=(x,y,c)=>{
        const dx=x-this.camera.x,dy=y-this.camera.y
        if(!c||dx<0||dx>=320||dy<0||dy>=200) return
        if(mask&&(mask[y*(world.width/8)+(x>>3)]&(128>>(x&7)))) return
        pixels[dy*320+dx]=palette[a.colors?.[c]??c]
      }
      const frames=this.pack.costumes.get(a.costume)
      if(frames?.pose) {
        const {anim,body,step}=this.animation(a,frames)
        for(const {f,x,y,mirror} of frames.pose(anim,step,body,a.limbs)) {
          for(let i=0;i<f.pixels.length;i++) {
            const dx=a.x+(mirror?-1:1)*(x+i%f.width),dy=a.y-(a.elevation??0)+y+Math.floor(i/f.width)
            paint(dx,dy,f.pixels[i])
          }
        }
        continue
      }
      if(!frames?.length) throw Error('Missing costume')
      const f=frames[a.goal?Math.floor(this.time/4)%frames.length:0]
      for(let i=0;i<f.pixels.length;i++) {
        const x=a.x+(i%f.width)-Math.floor(f.width/2),y=a.y-f.height+1+Math.floor(i/f.width)
        paint(x,y,f.pixels[i])
      }
    }
    return {width:320,height:200,pixels}
  }
  save() {
    const {pack,code,actors,owners,globals,locals,bits,pixels,...state}=this
    return JSON.stringify({format:1,id:pack.id,version:pack.version,state,actors:[...actors],owners:[...owners],
      arrays:[globals,locals,bits,pixels].map(a=>Array.from(a))})
  }
  static restore(pack,json) {
    const d=JSON.parse(json),v=new Adventure(pack),s=d.state
    if(!pack.id||d.format!==1||d.id!==pack.id||d.version!==pack.version||
       !Number.isInteger(s.pc)||s.pc<0||s.pc>v.code.length||!Array.isArray(s.stack)||s.stack.length>1024||
       !s.stack.every(Number.isInteger)||d.actors.length>256||d.owners.length>65536) throw Error('Incompatible save')
    for(const k of ['pc','stopped','scene','current','speech','time','stack']) v[k]=s[k]
    Object.assign(v.camera,s.camera)
    for(const key of ['screenRange','shake','bounds','paletteIndex','cutscenes','classFlags','boxFlags','verbs','verb','savedVerbs','labels']) if(s[key]!==undefined) v[key]=s[key]
    if(s.skipTarget!==undefined) v.skipTarget=s.skipTarget
    v.paletteOverrides=s.paletteOverrides??{}
    if(s.seed!==undefined) v.seed=s.seed
    v.objects=s.objects??{}
    if(s.textStyle) v.textStyle=s.textStyle
    if(s.roomMap) v.roomMap=s.roomMap
    if(s.effect!==undefined) v.effect=s.effect
    if(s.charset!==undefined) v.charset=s.charset
    if(s.colors) v.colors=s.colors
    v.dimensions=s.dimensions??{}
    v.strings=s.strings??{}
    v.cursor=s.cursor??0;v.userput=s.userput??0
    v.clock=s.clock??s.time*2
    v.wake=s.wake??0
    if(s.clock===undefined) {
      v.wake*=2
      for(const t of s.tasks??[]) if(t.wake) t.wake*=2
    }
    v.tasks=s.tasks??[]
    if(!Array.isArray(v.tasks)||v.tasks.length>32||v.tasks.some(t=>t.locals.length!==16||t.stack.length>1024)) throw Error('Bad tasks')
    v.actors=new Map(d.actors)
    v.owners=new Map(d.owners)
    for(const [i,a] of [v.globals,v.locals,v.bits,v.pixels].entries()) {
      if(d.arrays[i].length!==a.length||!d.arrays[i].every(Number.isInteger)) throw Error('Bad save array')
      a.set(d.arrays[i])
    }
    return v
  }
}
