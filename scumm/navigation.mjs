// Rasterize convex walk boxes once per room. Four-neighbour BFS never cuts a corner.
const cache=new WeakMap()
export function route(boxes,a,b,{width=320,height=200}={},snap=false) {
  let mask=cache.get(boxes)
  if(!mask||mask.width!==width||mask.height!==height) {
    mask=new Uint8Array(width*height)
    mask.width=width;mask.height=height
    for(const box of boxes) {
      const xs=box.map(p=>p[0]),ys=box.map(p=>p[1])
      // A zero-width box can describe a bridge. Join adjacent samples
      // through an orthogonal neighbour so the BFS can follow the slope.
      for(let edge=0;edge<4;edge++) {
        const [x0,y0]=box[edge],[x1,y1]=box[(edge+1)%4]
        const dx=x1-x0,dy=y1-y0,steps=Math.max(1,Math.abs(dx),Math.abs(dy))
        const mark=(x,y)=>{if(x>=0&&x<width&&y>=0&&y<height) mask[y*width+x]=1}
        let last=y0
        for(let i=0;i<=steps;i++) {
          const x=x0+Math.round(dx*i/steps),y=y0+Math.round(dy*i/steps)
          mark(x,last);mark(x,y);last=y
        }
      }
      const left=Math.max(0,Math.min(...xs)),right=Math.min(width-1,Math.max(...xs))
      const top=Math.max(0,Math.min(...ys)),bottom=Math.min(height-1,Math.max(...ys))
      for(let y=top;y<=bottom;y++) for(let x=left;x<=right;x++) {
        let pos=false,neg=false
        for(let i=0;i<4;i++) {
          const [x1,y1]=box[i],[x2,y2]=box[(i+1)%4]
          const v=(x2-x1)*(y-y1)-(y2-y1)*(x-x1)
          if(v>0) pos=true
          if(v<0) neg=true
        }
        if(!(pos&&neg)) mask[y*width+x]=1
      }
    }
    cache.set(boxes,mask)
  }
  const idx=p=>p.x>=0&&p.x<width&&p.y>=0&&p.y<height?p.x+width*p.y:-1
  function nearest(p) {
    const pos=idx(p)
    if(!snap||mask[pos]) return pos
    let best=-1,distance=Infinity
    for(let i=0;i<mask.length;i++) if(mask[i]) {
      const d=(p.x-i%width)**2+(p.y-Math.floor(i/width))**2
      if(d<distance){best=i;distance=d}
    }
    return best
  }
  const start=nearest(a),goal=nearest(b)
  if(!mask[start]||!mask[goal]) return null
  const parent=new Int32Array(width*height).fill(-1),queue=new Uint32Array(width*height)
  queue[0]=parent[start]=start
  for(let i=0,end=1;i<end&&parent[goal]<0;i++) {
    const p=queue[i]
    for(const q of [p-width,p+width,p-1,p+1]) {
      if(!mask[q]||parent[q]>=0||Math.abs(p%width-q%width)>1) continue
      parent[q]=p;queue[end++]=q
    }
  }
  if(parent[goal]<0) return null
  const path=[]
  for(let p=goal;p!==start;p=parent[p]) path.push(p)
  if(start!==idx(a)) path.push(start)
  return path
}
