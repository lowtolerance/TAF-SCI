import {VM,scripts} from './index.mjs'

import {route} from './navigation.mjs'
export {strips as room,limb as cel,archive,costume} from './resources.mjs'

const binary=new Map([[14,(a,b)=>+(a===b)],[15,(a,b)=>+(a!==b)],
  [20,(a,b)=>a+b],[21,(a,b)=>a-b],[22,(a,b)=>a*b],
  [23,(a,b)=>{if(!b) throw Error('Division by zero');return Math.trunc(a/b)}]])

export class Adventure extends VM {
  camera={x:0,y:0,target:0,targetY:0,follow:null}
  wake=0
  clock=0
  tasks=[]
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
  program(id,room) {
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
    } finally {delete this.active;Object.assign(this,saved)}
  }
  chore(a,n) {
    if(n>=248&&n<=255) {
      a.direction=n&3
      if(n>=252) {delete a.goal;delete a.path}
      delete a.anim
    } else a.anim=n*4+(a.direction??0)
    a.since=this.time
  }
  walk(a,x,y) {
    delete a.path
    const boxes=this.pack.walk?.get(a.room)
    if(boxes?.length) {
      const path=route(boxes,a,{x,y},this.pack.worlds?.get(a.room))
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
    this.scene=id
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
  talk(id) {
    let text=''
    for(let b=this.byte();b;b=this.byte()) {
      if(b>126||b<32||text.length>=512) throw Error('Unsupported dialogue')
      text+=String.fromCharCode(b)
    }
    this.speech={id,text,start:this.time,until:this.time+Math.max(60,text.length*3)}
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
  skipScene() {
    const task=this.tasks.findLast(t=>t.skipTarget!==undefined)??this
    if(task.skipTarget===undefined) return false
    task.pc=task.skipTarget;task.wake=0;delete task.skipTarget
    return true
  }
  extension(op) {
    const byte=flag=>flag?this.read():this.byte()
    const id=()=>byte(op&128)
    if(op===88) {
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
    else if(op===46) this.delay(this.word()+65536*this.byte())
    else if((op&127)===50) this.pan(this.arg(op&128),true)
    else if((op&127)===18) this.pan(this.arg(op&128))
    else if((op&127)===82) this.camera.follow=id()
    else if((op&31)===10) {
      const script=id(),args=[]
      for(let mode=this.byte();mode!==255;mode=this.byte()) {
        if(args.length>=16) throw Error('Argument limit')
        args.push(this.arg(mode&128))
      }
      this.start(script,args,!!(op&32))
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
          break
        }
        case 0x6b:this.cursorCommand(this.byte()-143);break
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
          if(mode===181) this.effect=this.pop()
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
        case 0x79:this.camera.follow=this.pop();break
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
        case 0xb0:case 0xb1:case 0xb2:
          this.delay(this.pop()*[1,60,3600][op-176]);return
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
        case 0x7f:case 0x7e:{
          const room=op===127?this.pop():null,y=this.pop(),x=this.pop(),a=this.actor(this.pop())
          if(room===null) this.walk(a,x,y)
          else {Object.assign(a,{x,y,room:room===255||room===-1?a.room:room});delete a.goal;delete a.path}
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
          else throw Error('Unsupported actor operation '+sub)
          break
        }
        case 0x71:{const owner=this.pop();this.take(this.pop(),owner);break}
        case 0x72:this.push(this.owners.get(this.pop())??0);break
        case 0x84:this.pop();this.take(this.pop());break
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
    const frame=this.clock%2===1
    if(frame) this.time++
    if(this.speech?.until<=this.time) this.speech=null
    if(!this.stopped&&(this.wake?this.clock>=this.wake:frame)) {
      this.wake=0
      if(this.pack.version===6) this.execute6()
      else super.tick()
    }
    for(const t of [...this.tasks]) if(this.tasks.includes(t)&&(t.wake?this.clock>=t.wake:frame)) {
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
    const body=a.anim??((a.goal?8:12)+(a.direction??0))
    const talk=16+(a.direction??0)
    const speaking=this.speech?.id===a.id&&rig.animations.has(talk)
    const start=speaking?this.speech.start:a.since
    return {body,anim:speaking?talk:body,step:Math.max(0,Math.floor((this.time-(start??0))/4))}
  }
  frame() {
    const palette=this.pack.palettes?.get(this.scene)??this.pack.palette
    const pixels=Uint16Array.from(this.pixels,v=>palette[v]??0)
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
        pixels[dy*320+dx]=palette[c]
      }
      const frames=this.pack.costumes.get(a.costume)
      if(frames?.pose) {
        const {anim,body,step}=this.animation(a,frames)
        for(const {f,x,y,mirror} of frames.pose(anim,step,body,a.limbs)) {
          for(let i=0;i<f.pixels.length;i++) {
            const dx=a.x+(mirror?-1:1)*(x+i%f.width),dy=a.y+y+Math.floor(i/f.width)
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
    for(const key of ['screenRange','shake','bounds']) if(s[key]!==undefined) v[key]=s[key]
    if(s.skipTarget!==undefined) v.skipTarget=s.skipTarget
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
