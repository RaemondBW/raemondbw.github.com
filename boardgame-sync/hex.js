// Three adjacent tile centers form an affine basis. Work in image coordinates so
// the same guide fits a rotated board and a rectangular camera crop on any screen.
function hexGuide(points) {
  if (!Array.isArray(points) || points.length!==3 ||
      !points.every(p=>p && [p.x,p.y].every(n=>Number.isFinite(n) && n>=0 && n<=1))) return null
  const [a,b,c] = points
  const u={x:b.x-a.x,y:b.y-a.y}, v={x:c.x-a.x,y:c.y-a.y}
  const lengths=[Math.hypot(u.x,u.y),Math.hypot(v.x,v.y),Math.hypot(c.x-b.x,c.y-b.y)]
  if (Math.min(...lengths)<.045 || Math.max(...lengths)>2*Math.min(...lengths) ||
      Math.abs(u.x*v.y-u.y*v.x)<.0025) return null
  const centers=[], edges=[], vertices=[]
  const inside=p=>p.x>=0 && p.x<=1 && p.y>=0 && p.y<=1
  const at=(i,j)=>({x:a.x+i*u.x+j*v.x,y:a.y+i*u.y+j*v.y})
  const offsets=[[1,1],[-1,2],[-2,1],[-1,-1],[1,-2],[2,-1]]
  for (let i=-12;i<=12;i++) for(let j=-12;j<=12;j++) {
    const center=at(i,j)
    if (inside(center)) centers.push(center)
    const ring=offsets.map(([s,t])=>at(i+s/3,j+t/3))
    for (let k=0;k<3;k++) {
      const from=ring[k],to=ring[k+1]
      if (k<2 && inside(from)) vertices.push(from)
      if (inside(from) && inside(to)) edges.push({from,to,x:(from.x+to.x)/2,y:(from.y+to.y)/2})
    }
  }
  function nearest(kind,p) {
    const items=kind==='Road'?edges:kind==='Robber'?centers:vertices
    const d=q=>Math.hypot(q.x-p.x,q.y-p.y)
    return items.reduce((best,q)=>!best || d(q)<d(best)?q:best,null)
  }
  return {centers,edges,vertices,nearest}
}
if (typeof module!=='undefined') module.exports=hexGuide
