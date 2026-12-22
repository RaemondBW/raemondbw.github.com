const $ = id=>document.getElementById(id)
const colors = ['#ec4a30','#217bdd','#f9b817','#22a76b','#9a59cc','#343339']
let room, state, me, mode='move', selected, origin, color=0, dragging, lastPing, timerToast, lastJPEG=0, lastChange, lastDice
function toast(text) {
  clearTimeout(timerToast)
  $('toast').textContent=text
  $('toast').hidden=false
  timerToast=setTimeout(()=>$('toast').hidden=true,3200)
}
function setStatus(text,live=false) {
  $('status').hidden=false
  $('status').classList.toggle('live',live)
  $('status').textContent=text
}
function readyToInvite(url) {
  $('invite').hidden=false
  $('link').value=url
  $('invite').onclick=()=>{ $('share').showModal(); $('dismiss').focus({preventScroll:true}) }
  $('sendLink').hidden=!native && !navigator.share
  $('sendLink').onclick=async()=>{
    if (native) sendNative('share',url)
    else try { await navigator.share({url}) } catch {}
  }
}
$('copy').onclick=async()=>{
  if (native) {
    sendNative('copy',$('link').value)
    $('share').close()
    toast('Link copied')
    return
  }
  try { await navigator.clipboard.writeText($('link').value);$('share').close();toast('Link copied') }
  catch { $('link').select();$('copy').textContent='Select and copy' }
}
$('dismiss').onclick=()=>$('share').close()
function roomEnded() {
  clearHand()
  $('table').hidden=true
  document.body.classList.remove('expanded')
  $('welcome').hidden=false
  $('join').hidden=true
  $('hint').textContent=''
  $('title').textContent='Table closed'
  $('intro').textContent='Ask the host for a fresh invite to play again.'
  setStatus('Ended')
}
const act=(type,data={})=>room.action({type,...data})
const nameOf=id=>state.players.find(p=>p.id===id)?.name || 'Player'
function node(tag,text,cls='') {
  const el=document.createElement(tag)
  el.textContent=text
  el.className=cls
  return el
}
function position(el,p) {
  el.style.left=p.x*100+'%'
  el.style.top=p.y*100+'%'
}
function boardSize() {
  const img=$('frame')
  if (!img.naturalWidth) return
  const ratio=img.naturalWidth/img.naturalHeight
  $('board').style.setProperty('--ratio',ratio)
  $('board').style.maxWidth=Math.max(290,innerHeight*.72)*ratio+'px'
}
$('frame').onload=()=>{boardSize();analyzeTray()}
window.addEventListener('resize',boardSize)
let settled, previous, latest, comparing=false, tap
$('compare').onclick=()=>{
  comparing=!comparing
  $('frame').src=comparing?previous:latest
  $('compare').textContent=comparing?'Now':'Before'
  $('boardTitle').textContent=comparing?'Previous':'Live board'
  $('board').classList.toggle('comparing',comparing)
  $('changed').hidden=$('alsoChanged').hidden=true
}
function showFrame({jpeg,change}) {
  lastJPEG=Date.now()
  $('camera').hidden=true
  latest='data:image/jpeg;base64,'+jpeg
  if (!comparing) $('frame').src=latest
  if (!settled) settled=latest
  if (change) {
    previous=settled
    settled=latest
    $('compare').hidden=false
    if (comparing) return
    position($('changed'),change)
    $('changed').hidden=false
    $('alsoChanged').hidden=!Number.isFinite(change.x2) || !Number.isFinite(change.y2)
    if (!$('alsoChanged').hidden) position($('alsoChanged'),{x:change.x2,y:change.y2})
    clearTimeout(lastChange)
    lastChange=setTimeout(()=>$('changed').hidden=$('alsoChanged').hidden=true,2400)
  }
}
function cameraStatus() {
  if (!state || state.demo) return
  const paused=state.paused
  $('camera').hidden=!paused && Date.now()-lastJPEG<4500
  $('camera').textContent=paused?'Camera paused':lastJPEG?'Last view · check camera':'Waiting for camera'
}
setInterval(cameraStatus,1500)
function render(s,id) {
  const incoming=s.pending && state?.pending?.id!==s.pending.id
  state=s;me=id
  $('welcome').hidden=true
  $('table').hidden=false
  $('boardTitle').textContent=s.demo?'Pine Passage':comparing?'Previous':'Live board'
  if (s.demo && !$('frame').hasAttribute('src')) $('frame').src='map.svg'
  $('end').hidden=$('gridLabel').hidden=me!==1
  $('pause').hidden=s.demo || me!==1
  $('pause').textContent=s.paused?'Resume':'Pause'
  cameraStatus()
  $('snap').value=s.snap
  $('grid').hidden=!s.snap
  $('grid').style.backgroundSize=(100/s.snap)+'% '+(100/s.snap)+'%'
  $('pass').disabled=me!==1 && me!==s.turn
  $('players').replaceChildren()
  for (const p of s.players.filter(p=>p.online)) {
    const row=node('div','',p.id===s.turn?'turn':'')
    row.append(node('span',p.name[0].toUpperCase(),'avatar'),node('span',p.name+(p.id===me?' (you)':'')+(p.sitOut?' · Watching':p.id===s.turn?(s.tray && !s.rolled?' · Rolls next':' · Turn'):'')))
    if (p.id===me) {
      for (const delta of [-1,1]) {
        const btn=node('button',delta<0?'−':'+')
        btn.setAttribute('aria-label',delta<0?'Subtract a point':'Add a point')
        btn.onclick=()=>act('score',{delta})
        if (delta===1) row.append(node('b',p.score))
        row.append(btn)
      }
    } else row.append(node('b',p.score+' pts'))
    $('players').append(row)
  }
  const d=s.dice
  if (!d && lastDice) {lastDice=null;$('result').replaceChildren(node('span','Roll to get started.'))}
  if (d && d.id!==lastDice) {
    lastDice=d.id
    $('result').replaceChildren()
    for (const n of d.rolls) {
      const die=node('div',n,'die')
      if (d.sides===6) {
        const dots=['','4','08','048','0268','02468','023568'][n]
        die.innerHTML='<svg viewBox="0 0 30 30" aria-label="'+n+'">'+[...dots].map(i=>'<circle cx="'+(7+i%3*8)+'" cy="'+(7+Math.floor(i/3)*8)+'" r="2.6"/>').join('')+'</svg>'
      }
      $('result').append(die)
      die.animate([{transform:'rotate(-15deg) scale(.6)'},{transform:'none'}],220)
    }
    $('result').append(node('span',d.name+' · '+d.sum))
  }
  $('feed').replaceChildren(...s.log.map(entry=>{
    const line=node('div','')
    line.append(node('time',new Date(entry.at).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'})),node('b',entry.name),' '+entry.message)
    return line
  }))
  if (s.ping && lastPing!==s.ping.id) {
    lastPing=s.ping.id
    if (Math.abs(Date.now()-s.ping.at)<10000) {
      position($('pointer'),s.ping)
      $('pointer').hidden=false
      setTimeout(()=>{if(lastPing===s.ping.id) $('pointer').hidden=true},3500)
      toast(s.ping.name+' pointed at the board')
    }
  }
  $('request').hidden=!s.pending
  if (s.pending) {
    if (incoming && staff()) {
      $('request').scrollIntoView({block:'nearest',behavior:'smooth'})
      sendNative('notify')
    }
    origin=null
    $('request').querySelector('b').textContent=nameOf(s.pending.by)+(s.pending.kind?' · '+s.pending.kind:' requested a move')
    $('done').textContent=s.pending.kind?'Placed':'Moved'
    $('done').hidden=!staff()
    $('cancel').hidden=!staff() && s.pending.by!==me
  }
  renderTools()
  if (selected && !state.pieces.some(p=>p.id===selected.id && p.rev===selected.rev)) selected=null
  draw()
}
function draw() {
  if (!dragging) {
    $('pieces').replaceChildren(...state.pieces.map(t=>{
      const el=node('div',t.label || '','piece'+(selected?.id===t.id?' selected':''))
      el.style.setProperty('--color',colors[t.color])
      if (t.label) el.classList.add('labeled')
      el.dataset.id=t.id
      position(el,t)
      return el
    }))
  }
  const move=state.pending, start=move?.from || origin
  let svg=''
  if (start) {
    const x=start.x*1000,y=start.y*1000
    svg='<circle cx="'+x+'" cy="'+y+'" r="24" fill="none" stroke="white" stroke-width="14"/><circle cx="'+x+'" cy="'+y+'" r="24" fill="none" stroke="#ff622d" stroke-width="8"/>'
    if (move?.kind==='Road') {
      const path='M'+x+' '+y+'L'+move.to.x*1000+' '+move.to.y*1000
      svg='<path d="'+path+'" stroke="white" stroke-linecap="round" stroke-width="28"/><path d="'+path+'" stroke="#ff5722" stroke-linecap="round" stroke-width="16"/>'
    } else if (move?.to) svg+='<path d="M'+x+' '+y+'L'+move.to.x*1000+' '+move.to.y*1000+'" stroke="#ff622d" stroke-width="12" marker-end="url(#arrow)"/>'
  }
  $('vectors').innerHTML=svg
  $('tip').textContent=mode==='move'?(selected?'Tap the destination.':origin?'Tap where it should go.':state.demo?'Drag a token, or tap two spots to request a move.':'Drag a token, or tap a physical piece and its destination.'):mode==='ping'?'Tap the board to point something out.':mode==='remove'?'Tap a virtual token to remove it.':''
  drawGuide()
  $('tokenLabel').hidden=$('colors').hidden=mode!=='place'
  document.querySelectorAll('[data-mode]').forEach(b=>b.classList.toggle('active',b.dataset.mode===mode))
}
function setMode(m) {mode=m; origin=null; selected=null; renderTools(); draw()}
document.querySelectorAll('[data-mode]').forEach(b=>b.onclick=()=>setMode(b.dataset.mode))
function coords(e) {
  const r=$('board').getBoundingClientRect()
  return {x:(e.clientX-r.x)/r.width,y:(e.clientY-r.y)/r.height}
}
$('board').onpointerdown=e=>{
  if (comparing || !e.isPrimary || e.button!==0 || dragging || !$('frame').naturalWidth) return
  const token=state.pieces.find(p=>p.id===Number(e.target.dataset.id))
  if (token && mode==='move') {
    dragging={token,el:e.target,start:coords(e),id:e.pointerId}
    $('board').setPointerCapture(e.pointerId)
    return
  }
  tap={token,id:e.pointerId,pt:coords(e)}
}
function boardTap(token,pt) {
  if (mode==='tray') {markTray(pt);return}
  if (toolTap(pt)) return
  if (mode==='remove') { if(token) act('remove',{id:token.id,rev:token.rev});return }
  if (mode==='place') { act('place',{...pt,color,label:$('tokenLabel').value});setMode('move');return }
  if (mode==='ping') { act('ping',pt);return }
  if (selected) { act('move',{id:selected.id,rev:selected.rev,...pt});setMode('move');return }
  if (state.pending) {toast('Waiting for the current move.');return}
  if (origin) { act('request',{from:origin,to:pt});origin=null }
  else origin=pt
  draw()
}
$('board').onpointermove=e=>{if(dragging?.id===e.pointerId) position(dragging.el,coords(e))}
$('board').onpointerup=e=>{
  if (tap?.id===e.pointerId) {
    const {token,pt}=tap
    tap=null
    const end=coords(e)
    if (Math.hypot(end.x-pt.x,end.y-pt.y)<.035) boardTap(token,pt)
    return
  }
  if (dragging?.id!==e.pointerId) return
  const {token,start}=dragging, pt=coords(e)
  dragging=origin=null
  if (Math.hypot(pt.x-start.x,pt.y-start.y)<.014) selected=selected?.id===token.id?null:token
  else {selected=null;act('move',{id:token.id,rev:token.rev,...pt})}
  draw()
}
$('board').onpointercancel=()=>{tap=dragging=null;draw()}
colors.forEach((c,i)=>{
  const b=node('button','',i?'':'chosen')
  b.style.background=c
  b.ariaLabel=['Red','Blue','Gold','Green','Purple','Black'][i]
  b.onclick=()=>{color=i;document.querySelector('#colors .chosen').className=''; b.className='chosen'}
  $('colors').append(b)
})
for (const n of [3,6,8,9,10,12,15,19]) $('snap').add(new Option(n+'×'+n,n))
for (const n of [1,2,3,4,5,6]) $('count').add(new Option(n+' ×',n))
for (const n of [4,6,8,10,12,20,100]) $('sides').add(new Option('d'+n,n))
$('sides').value=6
$('roll').onclick=()=>act('roll',{count:+$('count').value,sides:+$('sides').value})
$('pass').onclick=()=>act('pass')
$('snap').onchange=()=>act('grid',{size:+$('snap').value})
$('pause').onclick=()=>{act('pause',{value:!state.paused});sendNative('pause',state.paused)}
$('fit').onclick=()=>{$('fit').textContent=document.body.classList.toggle('expanded')?'Done':'Expand';scrollTo(0,0)}
$('done').onclick=()=>act('resolve',{id:state.pending.id,done:true})
$('cancel').onclick=()=>act('resolve',{id:state.pending.id,done:false})
$('say').onsubmit=e=>{e.preventDefault();act('note',{text:$('text').value});$('text').value=''}
$('end').onclick=()=>{
  if(native) sendNative('confirm')
  else if(confirm('End this table for everyone?')) room.end()
}
function begin(demo) {room=startRoom(null,'Host',demo)}
function setup() {
  if (native) {sendNative('ready');return}
  $('welcome').hidden=false
  $('status').hidden=true
  const hash=location.hash.slice(1)
  if (hash) {
    $('practice').hidden=true
    if (!/^[a-f0-9]{32}\.[a-f0-9]{32}$/.test(hash)) {
      $('intro').textContent='This invite looks incomplete. Ask the host to share a new link.'
      return
    }
    $('kicker').textContent='YOU’RE INVITED'
    $('intro').textContent='Join the live table. Your name and moves will be visible to everyone in the room.'
    $('join').hidden=false
    $('join').onsubmit=e=>{
      e.preventDefault()
      const name=$('name').value.trim()
      if (!name || room) return
      $('join').querySelector('button').disabled=true
      $('hint').textContent='Connecting to the table…'
      room=startRoom(hash,name)
    }
  } else $('practice').onclick=()=>begin(true)
}
