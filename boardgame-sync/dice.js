// Inspect only a dealer-marked, dark dice tray. Count enclosed, contrasting
// pips in compact face regions. Coordinates here are in source pixels.
function readTray({width:w,height:h,data}) {
  const n=w*h, tags=new Int32Array(n), queue=new Int32Array(n)
  const neighbors=[1,-1,w,-w]
  const seen=new Int32Array(n)
  let bright=0
  for (let i=0;i<n;i++) {
    const r=data[4*i],g=data[4*i+1],b=data[4*i+2]
    if ((r>145 && g>145 && b>145) || (r>142 && r>b*1.65 && (r>g*1.45 || g>106))) {
      tags[i]=-1
      bright++
    }
  }
  if (bright<35) return []
  const results=[]
  let serial=0
  for (let i=0;i<n;i++) {
    if (tags[i]!==-1) continue
    const label=++serial
    let left=w,right=0,top=h,bottom=0
    let size=1
    queue[0]=i
    tags[i]=label
    for(let j=0;j<size;j++) {
      const t=queue[j],x=t%w,y=(t/w)|0
      left=Math.min(x,left);right=Math.max(x,right);top=Math.min(y,top);bottom=Math.max(y,bottom)
      for(const step of neighbors) {
        const p=t+step
        if (tags[p]!==-1 || Math.abs(p%w-x)>1) continue
        tags[p]=label
        queue[size++]=p
      }
    }
    const width=right-left+1,height=bottom-top+1
    if (Math.min(width,height)<12 || left===0 || top===0 || right>=w-1 || bottom>=h-1 ||
        size/(width*height)<.34 || Math.max(width,height)/Math.min(width,height)>1.45) continue
    const holes=[]
    for(let y=top;y<=bottom;y++) for(let x=left;x<=right;x++) {
      const start=y*w+x
      if (tags[start]===label || seen[start]===label) continue
      let total=1,outer=false,sx=0,sy=0
      queue[0]=start
      // Track holes separately so a nearby die remains available for detection.
      seen[start]=label
      for(let j=0;j<total;j++) {
        const t=queue[j],a=t%w,b=(t/w)|0
        sx+=a;sy+=b
        if (a===left || a===right || b===top || b===bottom) outer=true
        for(const step of neighbors) {
          const p=t+step
          if(p%w<left || p%w>right || p<top*w || p>=(bottom+1)*w ||
            tags[p]===label || seen[p]===label) continue
          seen[p]=label
          queue[total++]=p
        }
      }
      if (!outer && total>=Math.max(2,size*.004) && total<size*.095)
        holes.push({x:sx/total,y:sy/total,area:total})
    }
    const count=holes.length
    if (count<1 || count>6) continue
    const cx=(left+right)/2,cy=(top+bottom)/2
    const avg=k=>holes.reduce((sum,p)=>sum+p[k],0)/count
    if (Math.hypot(avg('x')-cx,avg('y')-cy)>Math.sqrt(size)*.135) continue
    const center=holes.filter(q=>Math.hypot(q.x-cx,q.y-cy)<Math.sqrt(size)*.14)
    if (center.length!==count%2 || holes.some(q=>q.area>avg('area')*2.4)) continue
    results.push({count,x:cx,y:cy,size})
  }
  if (results.length!==2 || results[0].size>results[1].size*2.2 || results[1].size>results[0].size*2.2 ||
      bright>1.55*(results[0].size+results[1].size)) return null
  return results.sort((a,b)=>a.x-b.x)
}

// Require a clear tray between rolls, then a stable pair for several frames.
// Picking up a die or placing a road never advances the player by itself.
function rollWatcher() {
  let armed=false,clear=0,prior=null,stable=0
  return faces=>{
    if (faces?.length===0) {
      prior=null;stable=0
      if (++clear>=2) armed=true
      return {status:armed?'Ready for a roll':'Clear the tray'}
    }
    clear=0
    if (!armed) return {status:'Remove both dice to reset'}
    if (!faces) {prior=null;stable=0;return {status:'Waiting for two clear dice'}}
    const same=prior && faces.every((p,i)=>p.count===prior[i].count && Math.hypot(p.x-prior[i].x,p.y-prior[i].y)<3)
    stable=same?stable+1:1
    prior=faces
    if (stable<3) return {status:'Reading dice…'}
    armed=false;stable=0;prior=null
    return {status:'Roll recorded · Clear tray',rolls:faces.map(p=>p.count)}
  }
}
if (typeof module!=='undefined') module.exports={readTray,rollWatcher}
