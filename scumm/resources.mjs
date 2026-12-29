const view=b=>new DataView(b.buffer,b.byteOffset,b.length)
const u=(b,p)=>view(b).getUint16(p,true)
const d=(b,p)=>view(b).getUint32(p,true)
const s=(b,p)=>view(b).getInt16(p,true)
const tag=b=>String.fromCharCode(...b.subarray(0,4))
function check(ok,msg) { if(!ok) throw Error(msg) }

export function strips(b,w=320,h=200) {
  check(w>0&&w<=4096&&!(w%8)&&h>0&&h<=1024&&tag(b)==='SMAP'&&view(b).getUint32(4)===b.length,'Bad SMAP')
  const pixels=new Uint8Array(w*h)
  for(let x=0;x<w;x+=8) {
    let p=d(b,8+x/2)
    const end=x+8<w?d(b,12+x/2):b.length
    check(p>=8+w/2&&p<end&&end<=b.length,'Bad strip offset')
    const byte=()=>{check(p<end,'Truncated strip x='+x+' size='+w+'x'+h+' codec='+b[d(b,8+x/2)]);return b[p++]}
    const codec=byte(),bits=codec%10,family=Math.floor(codec/10)
    if([3,7,8,9,10].includes(codec)) {
      let offset=0,pending=0,buffer=0
      function take(n) {
        while(pending<n) { buffer|=byte()<<pending;pending+=8 }
        const value=buffer&((1<<n)-1)
        buffer>>>=n;pending-=n
        return value
      }
      const horizontal=codec===8||codec===9
      function emit(value) {
        check(offset<h*8,'Strip overflow')
        const dst=horizontal?(offset>>3)*w+x+(offset&7):(offset%h)*w+x+Math.floor(offset/h)
        if(value===null) check(dst%w!==0,'No preceding pixel')
        pixels[dst]=value??pixels[dst-1]
        offset++
      }
      let bank=0,delta=-1,color=codec===7?byte():0
      while(offset<h*8) {
        if(codec===3) {
          const op=take(4)
          if(op<4) {
            const v=bank+take(4)
            for(let n=op+2;n;n--) emit(v)
          } else if(op<8) {
            for(let n=op-3;n;n--) emit(bank+take(4))
          } else if(op<12) bank=take(4)*16
          else throw Error('Reserved palette command')
        } else if(codec===7) {
          if(offset&&take(1)) {
            if(!take(1)) {delta=-delta;color+=delta}
            else if(!take(1)) color+=delta
            else {color=take(8);delta=-1}
          }
          emit(color)
        } else if(horizontal) {
          const token=byte(),value=token&1?byte():undefined
          for(let n=(token>>1)+1;n;n--) emit(value??byte())
        } else {
          const op=byte(),pair=op>=192?byte():0
          const n=(op<128?op>>4:op&63)||byte()
          check(n,'Empty EGA run')
          for(let j=0;j<n;j++) emit(op<128?op&15:op<192?null:j%2?pair&15:pair>>4)
        }
      }
      continue
    }
    if(codec===2||codec===4) {
      const palette=codec===4?Array.from({length:byte()},byte):[]
      for(let i=0;i<h*8;) {
        const token=byte(),literal=token<palette.length
        const n=literal?1:token-palette.length+1
        const value=literal?palette[token]:byte()
        check(i+n<=8*h,'Strip run overflow')
        for(let j=0;j<n;j++,i++) pixels[(i%h)*w+x+Math.floor(i/h)]=value
      }
      continue
    }
    const raw=codec===1||codec===149,vertical=family===1||family===3
    check(raw||([1,2,3,4,6,8,10,12].includes(family)&&bits>=4&&bits<=8),'Unsupported SMAP codec '+codec)
    let color=raw?0:byte(),acc=0,left=0,step=-1,repeat=0
    function read(n) {
      while(left<n){acc|=byte()<<left;left+=8}
      const v=acc&((1<<n)-1)
      acc>>>=n;left-=n
      return v
    }
    for(let i=0;i<h*8;i++) {
      if(raw) color=byte()
      else if(repeat) repeat--
      else if(i&&read(1)) {
        if(!read(1)){color=read(bits);step=-1}
        else if(family<6){if(read(1)) step=-step;color+=step}
        else {
          const delta=read(3)-4
          if(delta) color+=delta
          else {repeat=read(8)-1;check(repeat>=0&&i+repeat<h*8,'Bad repeat')}
        }
      }
      pixels[vertical?(i%h)*w+x+Math.floor(i/h):(i>>3)*w+x+(i&7)]=color
    }
  }
  return pixels
}

// Each mask column has one bit per pixel, high bit at the left.
export function plane(b,w,h) {
  check(w>0&&w<=4096&&!(w%8)&&h>0&&h<=1024&&view(b).getUint32(4)===b.length,'Bad mask dimensions')
  const pitch=w/8,out=new Uint8Array(pitch*h)
  for(let col=0;col<pitch;col++) {
    let p=u(b,8+col*2)
    if(!p) continue
    check(p>=8+pitch*2,'Mask offset')
    for(let y=0;y<h;) {
      const control=b[p++],n=control&127
      check(n&&n+y<=h&&p+(control&128?1:n)<=b.length,'Bad mask run')
      const v=control&128?b[p++]:null
      for(let j=0;j<n;j++) out[(y++)*pitch+col]=v??b[p++]
    }
  }
  return out
}

export function limb(width,height,bytes,colors) {
  check(Number.isInteger(width)&&Number.isInteger(height)&&width>0&&height>0&&width<=640&&height<=400,'Bad cel size')
  const pixels=new Uint8Array(width*height),shift=colors.length===32?3:4
  for(let i=0,p=0;i<pixels.length;) {
    const b=bytes[p++],color=b>>shift,count=(b&((1<<shift)-1))||bytes[p++]
    check(count&&i+count<=pixels.length&&color<colors.length,'Bad costume run')
    for(let j=0;j<count;j++,i++) pixels[(i%height)*width+Math.floor(i/height)]=color?colors[color]:0
  }
  return {width,height,pixels}
}

export function costume(data) {
  const b=data.subarray(8),base=b[4]===67&&b[5]===79?6:0
  const count=b[base]+(base===6&&d(b,0)===0?0:1),format=b[base+1],size=format&1?32:16
  check([0x58,0x59,0x60,0x61].includes(format&127),'Unsupported COST format')
  const colors=b.subarray(base+2,base+2+size),table=base+2+size
  function ptr(i) {
    const v=u(b,i)
    if(!v) return null
    const p=v+base-6
    check(p>=0&&p<b.length,'Bad costume offset')
    return p
  }
  const cmds=ptr(table),cache=new Map(),animations=new Map()
  function image(l,id,depth=0) {
    check(depth<16&&l<16,'Invalid costume redirect')
    const t=ptr(table+2+l*2)
    check(t!==null,'Missing limb')
    const p=ptr(t+id*2)
    check(p!==null,'Missing picture')
    if(cache.has(p)) return cache.get(p)
    const extra=(format&126)===96
    if(extra&&b[p+12]!==255) return image(b[p+12],b[p+13],depth+1)
    const f=limb(u(b,p),u(b,p+2),b.subarray(p+(extra?14:12)),colors)
    Object.assign(f,{x:s(b,p+4),y:s(b,p+6),dx:s(b,p+8),dy:s(b,p+10)})
    if(cache.size>=128) cache.clear()
    cache.set(p,f)
    return f
  }
  for(let a=0;a<count;a++) {
    let p=ptr(table+34+2*a)
    if(p===null) continue
    const mask=u(b,p),tracks=[]
    p+=2
    for(let l=0;l<16;l++) if(mask&(32768>>l)) {
      const start=u(b,p);p+=2
      if(start===65535) continue
      const flags=b[p++],length=(flags&127)+1
      check(cmds!==null&&cmds+start+length<=b.length,'Bad animation '+[base,cmds,a,l,start,length])
      tracks.push({l,once:!!(flags&128),seq:b.subarray(cmds+start,cmds+start+length)})
    }
    if(tracks.length) animations.set(a,tracks)
  }
  function layersFor(id,previous) {
    const tracks=animations.get(id)??animations.values().next().value??[]
    const layers=new Map((animations.get(previous)??[]).map(t=>[t.l,t]))
    for(const t of tracks) layers.set(t.l,t)
    return [...layers.values()].sort((a,b)=>a.l-b.l)
  }
  return {animations,advance(actor,id,time,previous,emit) {
    const state=actor.limbs??={}
    for(const {l,seq,once} of layersFor(id,previous)) {
      const limb=state[l]??={stopped:false}
      if(limb.id===id&&limb.time===time) continue
      limb.id=id;limb.time=time
      if(once&&time>=seq.length) continue
      const cmd=seq[time%seq.length]&127
      if(cmd>=0x71&&cmd<=0x78) emit({actor:actor.id,limb:l,slot:cmd-0x71})
      if(cmd===0x79) limb.stopped=true
      if(cmd===0x7a) limb.stopped=false
      if(cmd===0x7c) actor.animCounter=(actor.animCounter??0)+1
    }
  },pose(id,time,previous,state) {
    let x=0,y=0
    const result=[]
    for(const {l,seq,once} of layersFor(id,previous)) {
      const n=once?Math.min(time,seq.length-1):time%seq.length
      let pic,hidden=false
      for(let j=!once&&time>=seq.length?n+1-seq.length:0;j<=n;j++) {
        const cmd=seq[(j+seq.length)%seq.length]&127
        if(cmd===0x79) hidden=true
        else if(cmd===0x7a) hidden=false
        else if(cmd===0x7b) pic=undefined
        else if(cmd<0x71) pic=cmd
      }
      if((state?.[l]?.stopped??hidden)||pic===undefined) continue
      const f=image(l,pic),mirror=!(format&128)&&id%4===0
      result.push({f,x:x+f.x,y:y+f.y,mirror})
      x+=f.dx;y-=f.dy
    }
    return result
  }}
}

function* chunks(b,p=0) {
  while(p<b.length) {
    const n=view(b).getUint32(p+4)
    check(n>=8&&p+n<=b.length,'Bad chunk at '+p)
    yield [tag(b.subarray(p)),b.subarray(p,p+n),p]
    p+=n
  }
}
function decode(b) {
  check(b instanceof Uint8Array&&b.length>=8&&b.length<=128*1024*1024,'Bad volume')
  if(/^[A-Z0-9]{4}$/.test(tag(b))) return b
  return Uint8Array.from(b,x=>x^0x69)
}
function directory(b) {
  const n=u(b,8)
  check(b.length>=10+5*n,'Truncated directory')
  return Array.from({length:n},(_,i)=>[b[10+i],d(b,10+n+4*i)])
}
function palette(b) {
  const a=new Uint16Array(256)
  for(let i=0;i<256;i++) {
    const p=8+i*3
    a[i]=(b[p]>>3)<<11|(b[p+1]>>2)<<5|b[p+2]>>3
  }
  return a
}
export function archive(index,volumes,{version,id,boot=1}={}) {
  check(id&&[5,6].includes(version),'Supply archive id and version')
  const dirs=new Map(),locations=new Map(),resources=new Map(),rooms=new Map(),costumes=new Map()
  const objects=new Map(),worlds=new Map()
  let decodedBytes=0
  const programs=new Map(),walk=new Map(),paletteSets=new Map(),palettes=new Map(),locals=new Map(),entries=new Map()
  const classes=[]
  for(const [k,b] of chunks(decode(index))) if(k==='DOBJ') {
    const n=u(b,8)
    check(10+n*5<=b.length,'Short object table')
    for(let i=0;i<n;i++) classes.push(d(b,10+n+4*i))
  }
  for(const [k,b] of chunks(decode(index))) if(['DSCR','DCOS','DSOU','DCHR','DROO'].includes(k)) dirs.set(k,directory(b))
  for(const file of volumes) {
    const bytes=decode(file)
    for(const [type,volume] of chunks(bytes)) {
      check(type==='LECF','Expected LECF')
      const offsets=new Map(),blocks=new Map()
      for(const [k,b,p] of chunks(volume,8)) {
        if(k==='LOFF') for(let i=0;i<b[8];i++) offsets.set(d(b,10+i*5),b[9+i*5])
        if(k==='LFLF') for(const [,child,q] of chunks(b,8)) blocks.set(p+q,child)
      }
      for(const [p,r] of offsets) {
        const block=blocks.get(p)
        check(block&&tag(block)==='ROOM'&&!locations.has(r),'Bad room location '+r)
        locations.set(r,{blocks,p,volume})
        let width=320,height=200,transparent=255
        const items=new Map()
        objects.set(r,items)
        function object(id) {
          if(!items.has(id)) items.set(id,{images:new Map()})
          return items.get(id)
        }
        const local=new Map(),masks=new Map()
        function reserve(n) {
          decodedBytes+=n
          check(decodedBytes<=64*1024*1024,'Room memory budget')
        }
        locals.set(r,local)
        function scan(container,depth=0) {
          check(depth<8,'Room nesting')
          for(const [k,b] of chunks(container,8)) {
            if(k==='TRNS') transparent=b[8]
            if(k==='OBCD') {
              let item
              for(const [name,c] of chunks(b,8)) {
                if(name==='CDHD') {
                  item=object(u(c,8))
                  if(version===5) Object.assign(item,{x:c[10]*8,y:c[11]*8,w:c[12]*8,h:c[13]*8,walkX:s(c,16),walkY:s(c,18),direction:c[20]})
                  else Object.assign(item,{x:s(c,10),y:s(c,12),w:u(c,14),h:u(c,16)})
                }
                if(item&&name==='VERB') item.verbs=c
                if(item&&name==='OBNA') item.name=new TextDecoder('latin1').decode(c.subarray(8)).split('\0')[0]
              }
            }
            if(k==='OBIM') {
              let item
              for(const [name,c] of chunks(b,8)) {
                if(name==='IMHD') item=object(u(c,8))
                if(item&&/^IM[0-9A-F]{2}$/.test(name)) {
                  for(const [part,img] of chunks(c,8)) if(part==='SMAP') item.images.set(parseInt(name.slice(2),16),img)
                }
              }
            }
            if(k==='RMHD'){width=u(b,8);height=u(b,10)}
            if(['RMIM','IM00','PALS','WRAP'].includes(k)) scan(b,depth+1)
            if(k==='SMAP') {
              reserve(width*height+64000)
              const source=strips(b,width,height)
              const screen=new Uint8Array(64000)
              for(let j=0;j<Math.min(height,200);j++)
                screen.set(source.subarray(j*width,j*width+Math.min(width,320)),j*320)
              rooms.set(r,screen)
              worlds.set(r,{width,height,source,masks})
            }
            if(/^ZP[0-9A-F]{2}$/.test(k)) {
              reserve(width*height/8)
              masks.set(parseInt(k.slice(2),16),plane(b,width,height))
            }
            if(k==='CLUT'||k==='APAL')  {
              if(!paletteSets.has(r)) paletteSets.set(r,[])
              paletteSets.get(r).push(palette(b))
              if(!palettes.has(r)) palettes.set(r,paletteSets.get(r)[0])
            }
            if(k==='LSCR') local.set(b[8],b.subarray(9))
            if(k==='ENCD'&&b.length>8) entries.set(r,b.subarray(8))
            if(k==='BOXD') {
              const boxes=[]
              for(let i=0;i<b[8];i++) {
                const o=(b.length===10+20*b[8]?10:9)+20*i
                if(b[o+17]&128) continue
                boxes.push(Array.from({length:4},(_,j)=>[s(b,o+j*4),s(b,o+j*4+2)]))
                boxes.at(-1).id=i
                boxes.at(-1).plane=b[o+16]&15
              }
              walk.set(r,boxes)
            }
          }
        }
        scan(block)
        for(const item of items.values()) item.transparent=transparent
      }
    }
  }
  for(const [key,kind] of [['DSCR','SCRP'],['DCOS','COST'],['DSOU','SOUN'],['DCHR','CHAR']]) {
    const rows=dirs.get(key)??[]
    rows.forEach(([r,off],i)=>{
      if(!r||off===0xffffffff) return
      const loc=locations.get(r),b=loc?.blocks.get(loc.p+off)
      if(!b&&loc) throw Error('Directory '+kind+' location '+loc.p+'+'+off+' tag '+tag(loc.volume.subarray(loc.p+off))+' room size '+loc.blocks.get(loc.p).length)
      check(b&&tag(b)===kind,'Missing '+kind+' '+i+' room '+r+' offset '+off+' actual '+(b?tag(b):'none'))
      resources.set(kind+':'+i,b)
      if(kind==='SCRP') programs.set(i,b.subarray(8))
      if(kind==='COST') {
        try {costumes.set(i,costume(b))}
        catch(e){throw Error('COST '+i+': '+e.message)}
      }
    })
  }
  const resource=resources.get('SCRP:'+boot)
  check(resource,'Missing boot script')
  return {id,version,resource,classes,objects,worlds,rooms,costumes,walk,paletteSets,palettes,programs,entries,locals,resources,boot,
    palette:palettes.values().next().value??new Uint16Array(256)}
}

// Caller supplies one game's flat filename -> Uint8Array collection.
export function openGame(files,options) {
  const groups=new Map()
  for(const [name,data] of files) {
    const match=/^(.+)\.(\d{3}|la\d)$/i.exec(name)
    if(!match) continue
    const group=match[1].toLowerCase()+(match[2].length===3&&/^la/i.test(match[2])?'.la':'.')
    const n=Number(match[2].replace(/^la/i,''))
    if(!groups.has(group)) groups.set(group,new Map())
    const parts=groups.get(group)
    check(!parts.has(n),'Duplicate file '+name)
    parts.set(n,data)
  }
  const candidates=[...groups.values()].filter(g=>g.has(0)&&g.size>1)
  check(candidates.length===1,'Expected one index and matching volumes')
  const [parts]=candidates
  const volumes=[]
  for(let i=1;i<parts.size;i++) {
    check(parts.has(i),'Missing disk '+i)
    volumes.push(parts.get(i))
  }
  return {...archive(parts.get(0),volumes,options),systemVariables:true}
}
