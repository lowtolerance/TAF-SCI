import {VM,scripts} from './index.mjs'

// SMAP including its chunk header, codec 1 (raw horizontal strips).
export function room(data,width=320,height=200) {
  if (!(data instanceof Uint8Array) || width!==320 || height!==200) throw Error('Expected DOS room')
  const view=new DataView(data.buffer,data.byteOffset,data.length)
  if(view.getUint32(0)!==0x534d4150 || view.getUint32(4)!==data.length) throw Error('Bad SMAP')
  const out=new Uint8Array(width*height)
  for(let x=0;x<width;x+=8) {
    let p=view.getUint32(8+x/2,true)
    if(p<168 || p+1601>data.length || data[p++]!==1) throw Error('Invalid or unsupported strip')
    for(let y=0;y<height;y++,p+=8) out.set(data.subarray(p,p+8),y*width+x)
  }
  return out
}

// Classic 16-color COST limb pixel stream, column-major. Zero is transparent.
export function cel(width,height,bytes,colors) {
  if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width>320||height>200) throw Error('Bad cel size')
  const pixels=new Uint8Array(width*height)
  for(let i=0,p=0;i<pixels.length;) {
    const b=bytes[p++], color=b>>4, count=(b&15)||bytes[p++]
    if(!count || i+count>pixels.length || color>=colors.length) throw Error('Bad costume run')
    for(let j=0;j<count;j++,i++) pixels[(i%height)*width+Math.floor(i/height)]=color?colors[color]:0
  }
  return {width,height,pixels}
}

const binary=new Map([[14,(a,b)=>+(a===b)],[15,(a,b)=>+(a!==b)],
  [20,(a,b)=>a+b],[21,(a,b)=>a-b],[22,(a,b)=>a*b],
  [23,(a,b)=>{if(!b) throw Error('Division by zero');return Math.trunc(a/b)}]])

export class Adventure extends VM {
  stack=[]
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
    if(!this.pack.rooms.has(id)) throw Error('Missing room '+id)
    this.scene=id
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
    this.speech={id,text,until:this.time+Math.max(60,text.length*3)}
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
        case 0x65:case 0x66:this.stopped=true;return
        case 0x6c:return
        case 0x73:this.jump(true);break
        case 0x7b:this.load(this.pop());break
        case 0x7f:case 0x7e:{
          const room=op===127?this.pop():null,y=this.pop(),x=this.pop(),a=this.actor(this.pop())
          if(room===null) a.goal={x,y}
          else {Object.assign(a,{x,y,room:room===255||room===-1?a.room:room});delete a.goal}
          break
        }
        case 0x9d:{
          const sub=this.byte()
          if(sub===197) this.current=this.pop()
          else if(sub===76) this.actor(this.current).costume=this.pop()
          else throw Error('Unsupported actor operation '+sub)
          break
        }
        case 0x71:{const owner=this.pop();this.take(this.pop(),owner);break}
        case 0x72:this.push(this.owners.get(this.pop())??0);break
        case 0x84:this.pop();this.take(this.pop());break
        case 0xba:this.talk(this.pop());break
        case 0xbb:this.talk(this.pack.ego??1);break
        default:throw Error('Unsupported v6 opcode '+op+' at '+(this.pc-1))
      }
    }
    throw Error('Instruction budget exceeded')
  }
  tick() {
    this.time++
    if(this.speech?.until<=this.time) this.speech=null
    if(!this.stopped) {
      if(this.pack.version===6) this.execute6()
      else super.tick()
    }
    for(const a of this.actors.values()) if(a.goal) {
      for(const k of ['x','y']) a[k]+=Math.max(-2,Math.min(2,a.goal[k]-a[k]))
      if(a.x===a.goal.x&&a.y===a.goal.y) delete a.goal
    }
    return !this.stopped
  }
  frame() {
    const pixels=Uint16Array.from(this.pixels,v=>this.pack.palette[v]??0)
    for(const a of [...this.actors.values()].sort((a,b)=>a.y-b.y)) {
      if(a.room!==this.scene||!a.costume) continue
      const frames=this.pack.costumes.get(a.costume)
      if(!frames?.length) throw Error('Missing costume')
      const f=frames[a.goal?Math.floor(this.time/4)%frames.length:0]
      for(let i=0;i<f.pixels.length;i++) {
        const x=a.x+(i%f.width)-Math.floor(f.width/2),y=a.y-f.height+1+Math.floor(i/f.width)
        if(f.pixels[i]&&x>=0&&x<320&&y>=0&&y<200) pixels[y*320+x]=this.pack.palette[f.pixels[i]]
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
    v.actors=new Map(d.actors)
    v.owners=new Map(d.owners)
    for(const [i,a] of [v.globals,v.locals,v.bits,v.pixels].entries()) {
      if(d.arrays[i].length!==a.length||!d.arrays[i].every(Number.isInteger)) throw Error('Bad save array')
      a.set(d.arrays[i])
    }
    return v
  }
}
