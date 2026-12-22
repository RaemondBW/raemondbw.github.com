// Inspect the dice region on the host. Count enclosed, contrasting
// pips in compact face regions. Coordinates here are in source pixels.
function readTray({width:w,height:h,data},expected=2,strip=false) {
  const n=w*h, tags=new Int32Array(n), queue=new Int32Array(n)
  const neighbors=[1,-1,w,-w]
  const seen=new Int32Array(n)
  let bright=0,background=0
  for (let i=0;i<n;i+=31) background+=data[4*i+1]
  background/=Math.ceil(n/31)
  const floor=Math.min(172,Math.max(94,background+25))
  for (let i=0;i<n;i++) {
    const r=data[4*i],g=data[4*i+1],b=data[4*i+2]
    if ((g>floor && b>floor-40 && r-b<(background>140?36:55) && g-b<42) ||
        (r>164 && r>b*2.4 && (r>g*1.8 || (g>145 && b<72)))) {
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
    if (Math.min(width,height)<9 || left===0 || top===0 || right>=w-1 || bottom>=h-1 ||
        size/(width*height)<.28 || Math.max(width,height)/Math.min(width,height)>1.45) continue
    let light=0
    for(let j=0;j<size;j++) {
      const t=queue[j]*4
      light+=Math.max(data[t],data[t+1],data[t+2])
    }
    const small=Math.min(width,height)<=14 || Math.max(width,height)<=16
    const limit=light/size*(small ? .56 : .36)
    const dark=i=>Math.max(data[4*i],data[4*i+1],data[4*i+2])<limit
    const cx=(left+right)/2,cy=(top+bottom)/2
    // Anti-aliased corners of tiny dice can disconnect from the main face.
    const span=Math.max(width,height)
    left=Math.max(0,left-3);top=Math.max(0,top-3)
    right=Math.min(w-1,right+3);bottom=Math.min(h-1,bottom+3)
    const holes=[]
    for(let y=top;y<=bottom;y++) for(let x=left;x<=right;x++) {
      const start=y*w+x
      if (!dark(start) || seen[start]===label) continue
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
            !dark(p) || seen[p]===label) continue
          seen[p]=label
          queue[total++]=p
        }
      }
      if (!outer && total>=Math.max(small ? 2 : 4,size*.007) && total<size*.14 && Math.hypot(sx/total-cx,sy/total-cy)<span*(small ? .52 : .44))
        holes.push({x:sx/total,y:sy/total,area:total})
    }
    const count=holes.length
    if (count<1 || count>6) continue
    const avg=k=>holes.reduce((sum,p)=>sum+p[k],0)/count
    if (Math.hypot(avg('x')-cx,avg('y')-cy)>span*.13) continue
    const center=holes.filter(q=>Math.hypot(q.x-avg('x'),q.y-avg('y'))<span*.12)
    if (center.length!==count%2 || holes.some(q=>q.area>avg('area')*2.4)) continue
    results.push({count,x:cx,y:cy,size})
  }
  if (!results.length && strip) return []
  if (results.length!==expected) return null
  if (expected===2 && (results[0].size>results[1].size*2.2 || results[1].size>results[0].size*2.2)) return null
  return results.sort((a,b)=>a.x-b.x)
}

// The opening view seeds the reference. Never credit dice already lying
// on the table. A reroll can happen entirely between camera samples.
function rollWatcher(strip=false) {
  let reference=null, clear=0, prior=null, stable=0, armed=false
  const distance=(p,q)=>Math.hypot(p.x-q.x,p.y-q.y)
  return faces=>{
    if (!faces?.length) {
      prior=null;stable=0
      if (faces && ++clear>=2 && (!strip || !reference)) armed=true
      if (!faces) clear=0
      return {status:armed?'Ready for a roll':'Waiting for a clear view'}
    }
    clear=0
    if (!reference && !armed) reference=faces
    const shifted=reference && faces.every(p=>reference.every(q=>distance(p,q)>Math.sqrt(p.size)*.6))
    if (!armed && !shifted) {
      stable=0;prior=null
      return {status:strip?'Roll above or below the board':'Clear the tray or roll again'}
    }
    const same=prior && faces.every(p=>prior.some(q=>p.count===q.count && distance(p,q)<3))
    stable=same?stable+1:1
    prior=faces
    if (stable<3) return {status:'Reading dice…'}
    armed=false;stable=0;prior=null;reference=faces
    return {status:'Roll recorded',rolls:faces.map(p=>p.count)}
  }
}
if (typeof module!=='undefined') module.exports={readTray,rollWatcher}
