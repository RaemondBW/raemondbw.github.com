const staff=()=>me===1 || me===state.controller
let trayStart=null, trayKey, watcher=rollWatcher(), staffKey, remoteKey
const analysisCanvas = document.createElement('canvas')
const analysisContext = analysisCanvas.getContext('2d',{willReadFrequently:true})
function analyzeTray() {
  if (!state?.tray || me!==1 || state.paused || shielding || comparing) return
  const img=$('frame'), b=state.tray
  const w=img.naturalWidth,h=img.naturalHeight
  if (!w || !h) return
  const cw=Math.round(b.w*w),ch=Math.round(b.h*h)
  if (analysisCanvas.width!==cw || analysisCanvas.height!==ch) {
    analysisCanvas.width=cw
    analysisCanvas.height=ch
  }
  analysisContext.drawImage(img,Math.round(b.x*w),Math.round(b.y*h),cw,ch,0,0,cw,ch)
  const r=watcher(readTray(analysisContext.getImageData(0,0,cw,ch)))
  $('watchStatus').textContent=r.status
  if (r.rolls) act('physical',{rolls:r.rolls})
}
function markTray(pt) {
  if (!trayStart) {trayStart=pt;draw();return}
  const box={x:Math.min(pt.x,trayStart.x),y:Math.min(pt.y,trayStart.y),w:Math.abs(pt.x-trayStart.x),h:Math.abs(pt.y-trayStart.y)}
  trayStart=null
  if (Math.min(box.w,box.h)<.06) {toast('Mark a larger dice area.');draw();return}
  act('tray',{box})
  setMode('move')
}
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
$('correct').onclick=()=>act('correct',{rolls:[+$('die1').value,+$('die2').value]})
function renderWatch() {
  $('watchControls').hidden=!state.catan || state.demo || (!staff() && !state.tray)
  $('watch').hidden=!staff()
  $('watch').textContent=state.tray?'Stop watching':mode==='tray'?'Cancel':'Watch dice'
  $('trayBox').hidden=!state.tray
  const key=JSON.stringify([state.tray,state.paused])
  if (trayKey!==key) {
    watcher=rollWatcher()
    trayKey=key
    if (state.tray) {
      const {x,y,w,h}=state.tray
      Object.assign($('trayBox').style,{left:x*100+'%',top:y*100+'%',width:w*100+'%',height:h*100+'%'})
    }
    $('watchStatus').textContent=!state.tray?'Use a dark tray and two light dice.':state.paused?'Paused':me===1?'Clear both dice first':'Automatic turns on'
  }
  const order=state.players.filter(q=>!q.sitOut)
  const next=state.tray && state.rolled?order[(order.findIndex(q=>q.id===state.turn)+1)%order.length]?.id:state.turn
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
