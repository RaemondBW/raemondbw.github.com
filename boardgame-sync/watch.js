const staff=()=>me===1 || me===state.controller
let trayStart=null, trayKey, watcher=rollWatcher(), staffKey, remoteKey
const analysisCanvas = document.createElement('canvas')
const analysisContext = analysisCanvas.getContext('2d',{willReadFrequently:true})
function analyzeTray() {
  if (!state?.tray || state.tray.strip || me!==1 || state.paused || shielding || comparing) return
  const img=$('frame'), b=state.tray
  const w=img.naturalWidth,h=img.naturalHeight
  if (!w || !h) return
  const cw=Math.round(b.w*w),ch=Math.round(b.h*h)
  if (analysisCanvas.width!==cw || analysisCanvas.height!==ch) {
    analysisCanvas.width=cw
    analysisCanvas.height=ch
  }
  analysisContext.drawImage(img,Math.round(b.x*w),Math.round(b.y*h),cw,ch,0,0,cw,ch)
  readRoll(readTray(analysisContext.getImageData(0,0,cw,ch),state.tray.count))
}
// The phone calls this separately from room.frame. These images never go
// into the shared <img>, comparison history, game state or WebRTC channel.
async function analyzeStrip(strips) {
  if (!state?.tray?.strip || me!==1 || state.paused || shielding) return
  if (!strips.some(Boolean)) {
    $('watchStatus').textContent='Leave space above or below the board and rescan.'
    return
  }
  const current=watcher
  let result=[], uncertain=false
  for (const [index,jpeg] of strips.entries()) {
    if (!jpeg) continue
    const image=new Image()
    image.src='data:image/jpeg;base64,'+jpeg
    try { await image.decode() } catch { return }
    if (current!==watcher || state.paused || shielding) return
    const {naturalWidth:w,naturalHeight:h}=image
    if (analysisCanvas.width!==w || analysisCanvas.height!==h) {
      analysisCanvas.width=w
      analysisCanvas.height=h
    }
    analysisContext.drawImage(image,0,0)
    const faces=readTray(analysisContext.getImageData(0,0,w,h),state.tray.count,true)
    if (!faces) uncertain=true
    else for (const face of faces) result.push({...face,y:face.y+index*2048})
  }
  // Do not choose between two simultaneous rolls.
  if (result.length>state.tray.count || (!result.length && uncertain)) result=null
  readRoll(result)
}
function readRoll(faces) {
  const r=watcher(faces)
  $('watchStatus').textContent=r.status
  if (r.rolls) act('physical',{rolls:r.rolls})
}
function markTray(pt) {
  if (!trayStart) {trayStart=pt;draw();return}
  const box={x:Math.min(pt.x,trayStart.x),y:Math.min(pt.y,trayStart.y),w:Math.abs(pt.x-trayStart.x),h:Math.abs(pt.y-trayStart.y)}
  trayStart=null
  if (Math.min(box.w,box.h)<.06) {toast('Mark a larger dice area.');draw();return}
  act('tray',{box,...watchOptions()})
  setMode('move')
}
function watchOptions() {
  return {count:+$('count').value,doubles:$('doubles').checked}
}
$('above').onclick=()=>{
  setMode('move')
  act('tray',{box:null,strip:true,...watchOptions()})
}
$('count').onchange=$('sides').onchange=()=>renderWatch()
$('watch').onclick=()=>{
  if (state.tray) {act('tray',{box:null});return}
  trayStart=null
  setMode(mode==='tray'?'move':'tray')
  $('board').scrollIntoView({block:'center'})
}
$('newSeat').onsubmit=e=>{
  e.preventDefault()
  act('local',{name:$('seatName').value})
  e.target.reset()
}
$('authorize').onclick=()=>act('controller',{id:Number($('remote').value)||null})
for (let n=1;n<=6;n++) for(const k of ['die1','die2']) $(k).add(new Option(n,n))
$('undo').onclick=()=>act('undoRoll')
$('correct').onclick=()=>act('correct',{rolls:[+$('die1').value,+$('die2').value].slice(0,state.tray.count)})
function renderWatch() {
  const eligible=state.catan || (+$('count').value<=2 && +$('sides').value===6)
  const strip=!!state.tray?.strip
  $('watchControls').hidden=state.demo || (!staff() && !state.tray) || (!eligible && !state.tray)
  $('above').hidden=me!==1 || !native || !!state.tray
  $('bonus').hidden=!staff() || state.catan || !!state.tray || +$('count').value!==2
  $('die2').hidden=state.tray?.count===1
  $('watch').hidden=!staff()
  $('watch').textContent=state.tray?'Stop watching':mode==='tray'?'Cancel':'Mark dice area'
  $('trayBox').hidden=!state.tray || strip
  const key=JSON.stringify([state.tray,state.paused])
  if (trayKey!==key) {
    watcher=rollWatcher(strip)
    if (me===1) sendNative('watchStrip',strip && !state.paused)
    trayKey=key
    if (state.tray && !strip) {
      const {x,y,w,h}=state.tray
      Object.assign($('trayBox').style,{left:x*100+'%',top:y*100+'%',width:w*100+'%',height:h*100+'%'})
    }
    $('watchStatus').textContent=!state.tray?'Use light dice with dark pips. Leave space above or below the board.':state.paused?'Paused':me===1?(strip?'Roll above or below the board, within camera view.':'Clear the dice area first'):'Automatic turns on'
  }
  const order=state.players.filter(q=>!q.sitOut)
  const again=state.tray?.doubles && state.dice?.rolls[0]===state.dice?.rolls[1]
  const next=state.tray && state.rolled && !again?order[(order.findIndex(q=>q.id===state.turn)+1)%order.length]?.id:state.turn
  $('turnBanner').hidden=!state.tray
  if (state.tray) {
    const playing=state.rolled?nameOf(state.turn)+' · '+state.dice.sum+' rolled':''
    $('turnBanner').replaceChildren(node('b',playing || 'Automatic turns'),node('span',nameOf(next)+' rolls next'))
  }
  $('roll').disabled=!!state.tray && !staff() && next!==me
  $('pass').disabled=!staff() && state.turn!==me
  $('settings').hidden=!staff()
  $('remoteSetup').hidden=me!==1 || !native || state.demo
  $('corrections').hidden=!state.tray
  $('undo').disabled=!state.lastTurn
  if (!staff()) return
  const users=state.players.filter(p=>p.online && !p.local && p.id!==1)
  const optionsKey=JSON.stringify([state.controller,users.map(p=>p.id)])
  if (remoteKey!==optionsKey) {
    remoteKey=optionsKey
    $('remote').replaceChildren(new Option('No remote',0),...users.map(p=>new Option(p.name,p.id)))
    $('remote').value=state.controller||0
  }
  const seatKey=JSON.stringify(state.players.map(p=>[p.id,p.sitOut,p.online]))
  if (staffKey===seatKey) return
  staffKey=seatKey
  $('seats').replaceChildren(...state.players.map((p,i)=>{
    const row=node('div','','row')
    row.append(node('span',p.name+(p.online?'':' · Offline')))
    for (const [op,text] of [['up','↑'],['toggle',p.sitOut?'Include':'Skip'],['start','Roll next']]) {
      const b=node('button',text,'sub')
      b.disabled=(op==='up' && !i) || (op==='start' && p.sitOut)
      b.onclick=()=>act('seat',{op,id:p.id})
      row.append(b)
    }
    return row
  }))
}
