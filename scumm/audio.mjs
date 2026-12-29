// Existing embedded MIDI is passed intact to the host FM player.
function patches() {
  const bytes=new Uint8Array(8+175*36)
  bytes.set(new TextEncoder().encode('#OPL_II#'))
  for(let i=0;i<175;i++) {
    const pos=12+36*i
    bytes.set([1+i%3,0xf4,0x77,0,0,24+i%12,2,1,0xf3,0x67,0,0,2],pos)
  }
  return bytes
}
const instruments=patches()
function midi(bytes) {
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.length)
  for(let i=0;i<=Math.min(bytes.length-14,4096);i++) {
    if(bytes[i]!==77||tag(bytes,i)!=='MThd'||view.getUint32(i+4)!==6) continue
    let pos=i+14
    const count=view.getUint16(i+10)
    if(!count||count>256) continue
    for(let n=0;n<count;n++) {
      if(pos+8>bytes.length||tag(bytes,pos)!=='MTrk') throw Error('Missing MIDI track')
      pos+=8+view.getUint32(pos+4)
      if(pos>bytes.length) throw Error('Short MIDI track')
    }
    return {fm:{song:bytes.slice(i,pos),instruments},channel:'music'}
  }
}

const tag=(b,i,n=4)=>String.fromCharCode(...b.subarray(i,i+n))
export function sample(bytes) {
  if(!(bytes instanceof Uint8Array)||bytes.length>8*1024*1024) throw Error('Invalid sound')
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.length)
  for(let i=0;i<=Math.min(bytes.length-12,4096);i++) {
    if(tag(bytes,i)==='RIFF'&&tag(bytes,i+8)==='WAVE') {
      const end=i+8+view.getUint32(i+4,true)
      if(end>bytes.length||end<i+44) throw Error('Bad WAV length')
      return {sample:bytes.slice(i,end)}
    }
    if(tag(bytes,i,20)!=='Creative Voice File\x1a') continue
    let p=i+view.getUint16(i+20,true),rate,bits,total=0
    if(p<i+26||p>=bytes.length) throw Error('Bad VOC offset')
    const parts=[]
    while(p<bytes.length) {
      const type=bytes[p++]
      if(!type) break
      if(p+3>bytes.length) throw Error('Short VOC header')
      const length=bytes[p]+256*bytes[p+1]+65536*bytes[p+2]
      p+=3
      const end=p+length
      if(end>bytes.length||parts.length>=4096) throw Error('Invalid VOC block')
      let hz=rate,depth=bits
      if(type===1) {
        if(length<2||bytes[p+1]) throw Error('Expected unsigned PCM')
        hz=Math.round(1000000/(256-bytes[p]));depth=8;p+=2
      } else if(type===9) {
        if(length<12||bytes[p+5]!==1) throw Error('Expected mono VOC')
        hz=view.getUint32(p,true);depth=bytes[p+4]
        const format=view.getUint16(p+6,true)
        if(!((format===0&&depth===8)||(format===4&&depth===16))) throw Error('Unsupported VOC encoding')
        p+=12
      } else if(type===4||type===5) {p=end;continue}
      else if(type!==2||!rate) throw Error('Unsupported VOC block '+type)
      if(hz<1000||hz>192000||(rate&&(rate!==hz||bits!==depth))||(end-p)%(depth/8)) throw Error('Invalid VOC format')
      rate=hz;bits=depth
      parts.push(bytes.subarray(p,end));total+=end-p;p=end
    }
    if(!total) throw Error('Empty VOC')
    const sample=new Uint8Array(total)
    let pos=0
    for(const part of parts){sample.set(part,pos);pos+=part.length}
    return {sample,raw:{rate,bits}}
  }
  throw Error('No supported digital sample')
}
export function soundAssets(pack,skip=()=>{}) {
  const sounds={}
  let size=0
  for(const [key,data] of pack.resources??[]) {
    if(!/^SOUN:\d+$/.test(key)) continue
    try {
      const asset=midi(data)??sample(data)
      const length=asset.fm?asset.fm.song.length+instruments.length:asset.sample.length
      if(size+length>32*1024*1024||Object.keys(sounds).length>=1024) throw Error('Sound bank full')
      size+=length
      sounds['scumm.'+key.slice(5)]={channel:'effects',...asset}
    } catch(e) {skip(key,e)}
  }
  return sounds
}
export function playback(service) {
  const voices=new Map(), tracks=new Set()
  function stop(id) {
    voices.get(id)?.stop()
    tracks.delete(id)
    voices.delete(id)
  }
  function close(){for(const id of voices.keys()) stop(id)}
  return {stop,close,stopMusic(){for(const id of tracks) stop(id)},play(id,music=false) {
    if(!service||id<=0) return
    stop(id)
    if(voices.size>=32) stop(voices.keys().next().value)
    try {
      const handle=service.play('scumm.'+id,{channel:music?'music':'effects'})
      if(handle) {voices.set(id,handle);if(music) tracks.add(id)}
    } catch(e) {if(!(e instanceof Error)) throw e}
  },running(id){return !!voices.get(id)?.active}}
}
