// Rasterize convex walk boxes once per room. Four-neighbour BFS never cuts a corner.
const cache=new WeakMap()
export function route(boxes,a,b) {
  let mask=cache.get(boxes)
  if(!mask) {
    mask=new Uint8Array(64000)
    for(const box of boxes) {
      const xs=box.map(p=>p[0]),ys=box.map(p=>p[1])
      const left=Math.max(0,Math.min(...xs)),right=Math.min(319,Math.max(...xs))
      const top=Math.max(0,Math.min(...ys)),bottom=Math.min(199,Math.max(...ys))
      for(let y=top;y<=bottom;y++) for(let x=left;x<=right;x++) {
        let pos=false,neg=false
        for(let i=0;i<4;i++) {
          const [x1,y1]=box[i],[x2,y2]=box[(i+1)%4]
          const v=(x2-x1)*(y-y1)-(y2-y1)*(x-x1)
          if(v>0) pos=true
          if(v<0) neg=true
        }
        if(!(pos&&neg)) mask[y*320+x]=1
      }
    }
    cache.set(boxes,mask)
  }
  const idx=p=>p.x>=0&&p.x<320&&p.y>=0&&p.y<200?p.x+320*p.y:-1
  const start=idx(a),goal=idx(b)
  if(!mask[start]||!mask[goal]) return null
  const parent=new Int32Array(64000).fill(-1),queue=new Uint16Array(64000)
  queue[0]=parent[start]=start
  for(let i=0,end=1;i<end&&parent[goal]<0;i++) {
    const p=queue[i]
    for(const q of [p-320,p+320,p-1,p+1]) {
      if(!mask[q]||parent[q]>=0||Math.abs(p%320-q%320)>1) continue
      parent[q]=p;queue[end++]=q
    }
  }
  if(parent[goal]<0) return null
  const path=[]
  for(let p=goal;p!==start;p=parent[p]) path.push(p)
  return path
}
