// Experimental SCUMM v5 subset. Input is a decoded SCRP or LECF resource.
// Operand reference: https://grogvm.dev/docs/scumm/opcode-reference/
export function scripts(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length > 67108864) throw Error('Invalid archive')
  const found = []
  function scan(start,end,depth) {
    if (depth > 8) throw Error('Chunk nesting')
    for (let i=start; i<end;) {
      if (i+8>end) throw Error('Short chunk')
      const tag=String.fromCharCode(...bytes.subarray(i,i+4))
      const size=new DataView(bytes.buffer,bytes.byteOffset+i,8).getUint32(4)
      if (size<8 || i+size>end) throw Error('Invalid '+tag+' length')
      if (tag==='SCRP') {
        if (found.length>=4096) throw Error('Script limit')
        found.push(bytes.subarray(i+8,i+size))
      }
      if (['LECF','LFLF','ROOM'].includes(tag)) scan(i+8,i+size,depth+1)
      i+=size
    }
  }
  scan(0,bytes.length,0)
  return found
}

const arithmetic = new Map([
  [0x1a,(_,b)=>b],[0x5a,(a,b)=>a+b],[0x3a,(a,b)=>a-b],
  [0x1b,(a,b)=>a*b],[0x17,(a,b)=>a&b],[0x57,(a,b)=>a|b],
  [0x5b,(a,b)=>{if (!b) throw Error('Division by zero'); return Math.trunc(a/b)}]
])
const compare = new Map([[0x48,(a,b)=>a===b],[8,(a,b)=>a!==b],
  [0x44,(a,b)=>a<b],[0x78,(a,b)=>a>b],[4,(a,b)=>a>=b],[0x38,(a,b)=>a<=b]])

export class VM {
  globals = new Int16Array(8192)
  locals = new Int16Array(16)
  bits = new Uint8Array(32768)
  pixels = new Uint8Array(320*200)
  pc=0
  stopped=false
  constructor(code) {
    if (!(code instanceof Uint8Array)) throw Error('Expected bytecode')
    this.code=Uint8Array.from(code)
  }
  byte() {
    if (this.pc>=this.code.length) throw Error('Truncated script at '+this.pc)
    return this.code[this.pc++]
  }
  word() { return this.byte() | this.byte()<<8 }
  signed() { return this.word()<<16>>16 }
  ref(n=this.word()) {
    if(this.pack?.version===5&&(n&8192)) {
      const index=this.word()
      let offset=index&4095
      if(index&8192) {
        const [a,i]=this.ref(index&~8192)
        offset=a[i]
      }
      n=(n+offset)&~8192
      if(n<0||n>65535) throw Error("Invalid variable offset")
    }
    if (n&32768) return [this.bits,n&32767]
    if (n<8192) return [this.globals,n]
    if (n>=16384 && n<16400) return [this.locals,n-16384]
    throw Error('Unsupported variable '+n)
  }
  read() { const [a,i]=this.ref(); return a[i] }
  arg(flag) { return flag ? this.read() : this.signed() }
  jump(condition) {
    const delta=this.signed()
    if (!condition) return
    this.pc+=delta
    if (this.pc<0 || this.pc>=this.code.length) throw Error('Invalid branch')
  }
  box(op) {
    const x=this.arg(op&128), y=this.arg(op&64), aux=this.byte()
    const right=this.arg(aux&128), bottom=this.arg(aux&64)
    const color=aux&32 ? this.read() : this.byte()
    if (color<0 || color>255) throw Error('Unsupported color')
    const left=Math.max(0,x), end=Math.min(320,right+1)
    if (left<end) for(let row=Math.max(0,y);row<=Math.min(199,bottom);row++)
      this.pixels.fill(color,row*320+left,row*320+end)
  }
  tick() {
    if (this.stopped) return false
    for (let count=0;count<4096;count++) {
      const op=this.byte(), base=op&127
      if (op===0 || op===160) { this.stopped=true; return false }
      if (op===128) return true
      if (this.extension?.(op)) {
        if (this.stopped) return false
        if ((this.active??this).wake>this.clock) return true
        continue
      }
      if (op===24) this.jump(true)
      else if ((op&63)===63) this.box(op)
      else if (compare.has(base)) {
        const v=this.read()
        this.jump(!compare.get(base)(this.arg(op&128),v))
      } else if (arithmetic.has(base) || base===70) {
        const [a,i]=this.ref()
        const result=base===70 ? a[i]+(op===70?1:-1) : arithmetic.get(base)(a[i],this.arg(op&128))
        a[i]=a===this.bits ? Number(result!==0) : result
      } else throw Error('Unsupported v5 opcode 0x'+op.toString(16)+' at '+(this.pc-1))
    }
    throw Error('Instruction budget exceeded')
  }
}

// Original interactive fixture. Globals 100/101 are supplied by the host.
export function demo() {
  const body=[63,0,0,0,0,0,63,1,199,0,1,
    154,102,0,100,0,90,102,0,9,0,154,103,0,101,0,90,103,0,9,0,
    255,100,0,101,0,192,102,0,103,0,2,128,24]
  const offset=-(body.length+2)
  return Uint8Array.of(83,67,82,80,0,0,0,body.length+10,...body,offset&255,offset>>8)
}

export function player(resource=demo(),index=0,palette=[0,0x0929,0xff45]) {
  return async ui=>{
    const {Bitmap,createElement:h,runView}=await import('@lowtolerance/taf')
    const vm=new VM(scripts(resource)[index])
    const g=vm.globals
    function move(x,y) {
      g[100]=Math.max(0,Math.min(319,Math.floor(x)))
      g[101]=Math.max(0,Math.min(199,Math.floor(y)))
    }
    move(155,95)
    const point=e=>move((e.screenCol+.5)*320/ui.cols,(e.screenRow+.5)*200/ui.rows)
    const render=()=>h(Bitmap,{id:'scumm',onPointer:point,onDrag:point,
      frame:{width:320,height:200,pixels:Uint16Array.from(vm.pixels,i=>palette[i]??0)}})
    vm.tick()
    return runView(ui,render,{pointer:true,simulation:{tickRate:30,maxSteps:2,maxFPS:1,
      update(dt,n,a,ctx){if (!vm.stopped) {vm.tick();ctx.invalidate()}} },
      onKey({key},ctx){
        if (['escape','esc','f12'].includes(key.name)) return ctx.exit({reason:'left'})
        const d=new Map([['left',[-4,0]],['right',[4,0]],['up',[0,-4]],['down',[0,4]]]).get(key.name)
        if (d) move(g[100]+d[0],g[101]+d[1])
      }})
  }
}
export default player()
